"""Function 25 — approval-gated outbound sends + follow-up tracking."""

import time

import pytest

from connectors.base import StubTransport
from connectors.messaging.followup import FollowUpTracker, ConvState
from connectors.messaging.messenger import (MessengerConnector,
                                            MessengerWindowClosed)
from connectors.messaging.send_gate import (
    OutboundSendGate, SendProposal, _PROPOSAL_ARGS,
    _evict_stale_proposal_args)
from connectors.messaging.slack import SlackConnector
from connectors.messaging.whatsapp import (OptInMissing, SendNotApproved,
                                           TemplateNotApproved,
                                           WhatsAppConnector, GRAPH)
from sentinel.vault import Vault

USER = "u_alice"
OTHER = "u_bob"
NOW = time.time()


def _wa(vault, stub, templates=("hello_world",)):
    vault.store(USER, "whatsapp_business", "wa-token")
    wa = WhatsAppConnector(user_id=USER, vault=vault, transport=stub,
                           credential_name="whatsapp_business",
                           approved_templates=templates,
                           phone_number_id="pn_123")
    return wa


def _gate(vault, stub, wa=None):
    wa = wa or _wa(vault, stub)
    return OutboundSendGate(connectors={"whatsapp": wa})


def _proposal(**kw):
    base = dict(user_id=USER, channel="whatsapp", recipient="+201000000001",
                body="Hi, your order is ready.", purpose="order update",
                turn_id="t1", session_id="s1", task_id="k1")
    base.update(kw)
    return SendProposal(**base)


def _approve(gate, approval_id):
    gate.approvals.respond(USER, approval_id, approve=True)


def test_send_refused_without_opt_in(vault, stub):
    gate = _gate(vault, stub)
    with pytest.raises(OptInMissing):
        gate.propose(_proposal())
    assert gate.tracker.list_for_user(USER) == []  # never even tracked


def test_freeform_refused_outside_24h_window(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    gate = _gate(vault, stub, wa)
    # No inbound ever -> window closed -> free-form is a policy failure.
    with pytest.raises(TemplateNotApproved):
        gate.propose(_proposal())


def test_full_flow_approve_then_send(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)  # window open
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.abc"}]})
    gate = _gate(vault, stub, wa)
    out = gate.propose(_proposal())
    approval_id, conv_id = out["approval_id"], out["conversation_id"]
    assert out["state"].startswith("parked")

    # Execute BEFORE approval -> refused, and nothing was sent.
    with pytest.raises(SendNotApproved):
        gate.execute(USER, approval_id, conv_id)
    assert stub.calls == []

    _approve(gate, approval_id)
    result = gate.execute(USER, approval_id, conv_id)
    assert result["ok"] is True
    assert result["state"] == "awaiting_reply"
    assert result["message_id"] == "wamid.abc"
    assert result["provenance"] == "stub"
    conv = gate.tracker.get(USER, conv_id)
    assert conv.state is ConvState.AWAITING_REPLY
    assert conv.sent_message_id == "wamid.abc"
    # The provider saw the exact approved body, once, with the token.
    assert len(stub.calls) == 1
    assert stub.calls[0]["body"]["text"]["body"] == "Hi, your order is ready."
    assert stub.calls[0]["headers"]["Authorization"] == "Bearer wa-token"


def test_once_grant_consumed_after_first_execute(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.abc"}]})
    gate = _gate(vault, stub, wa)
    out = gate.propose(_proposal())
    _approve(gate, out["approval_id"])
    assert gate.execute(USER, out["approval_id"], out["conversation_id"])["ok"]
    # Second execute: the ONCE grant is consumed -> refused, no 2nd send.
    with pytest.raises(SendNotApproved):
        gate.execute(USER, out["approval_id"], out["conversation_id"])
    assert len(stub.calls) == 1


def test_denied_approval_never_sends(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    gate = _gate(vault, stub, wa)
    out = gate.propose(_proposal())
    gate.approvals.respond(USER, out["approval_id"], approve=False)
    with pytest.raises(SendNotApproved):
        gate.execute(USER, out["approval_id"], out["conversation_id"])
    assert stub.calls == []
    conv = gate.tracker.get(USER, out["conversation_id"])
    assert conv.state is ConvState.PENDING  # recorded, not dropped


def test_expired_approval_is_deny(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    gate = _gate(vault, stub, wa)
    gate.approvals.ttl_seconds = 60.0
    out = gate.propose(_proposal())
    gate.approvals.sweep_expired(NOW + 61)
    with pytest.raises(SendNotApproved):
        gate.execute(USER, out["approval_id"], out["conversation_id"])
    assert stub.calls == []


def test_direct_connector_send_without_approval_refused(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    with pytest.raises(SendNotApproved):
        wa.send(USER, "+201000000001", text="bypass?")
    assert stub.calls == []
    # Messenger and Slack: same rule.
    vault.store(USER, "messenger", "ms-token")
    ms = MessengerConnector(user_id=USER, vault=vault, transport=stub,
                            credential_name="messenger")
    with pytest.raises(SendNotApproved):
        ms.send(USER, "psid_1", text="bypass?")
    vault.store(USER, "slack", "xoxb-test")
    sl = SlackConnector(user_id=USER, vault=vault, transport=stub,
                        credential_name="slack")
    with pytest.raises(SendNotApproved):
        sl.post_message(USER, "C1", text="bypass?")
    assert stub.calls == []


def test_template_send_outside_window(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.tpl"}]})
    gate = _gate(vault, stub, wa)
    out = gate.propose(_proposal(template="hello_world",
                                 template_params=["Alice"],
                                 body=""))
    _approve(gate, out["approval_id"])
    result = gate.execute(USER, out["approval_id"], out["conversation_id"])
    assert result["ok"] is True
    body = stub.calls[0]["body"]
    assert body["type"] == "template"
    assert body["template"]["name"] == "hello_world"


def test_unapproved_template_refused(vault, stub):
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    gate = _gate(vault, stub, wa)
    with pytest.raises(TemplateNotApproved):
        gate.propose(_proposal(template="not_approved", body=""))


def test_cross_channel_execute_refused_both_directions(vault, stub):
    """Fix-round §C1 (review D1, proven live by the reviewer): a Slack
    approval (recipient C9, body HELLO-SLACK) executed against a
    WhatsApp conversation sent WhatsApp to +201 with the Slack body.
    An approval for send X must never authorise send Y — in either
    direction — and the refused execute must make no provider call and
    must not consume the grant, so the correct execute still works."""
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    vault.store(USER, "slack", "xoxb-test")
    sl = SlackConnector(user_id=USER, vault=vault, transport=stub,
                        credential_name="slack")
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.abc"}]})
    stub.register("POST", "https://slack.com/api/chat.postMessage", 200,
                  {"ok": True, "ts": "123.456"})
    gate = OutboundSendGate(connectors={"whatsapp": wa, "slack": sl})
    slack_out = gate.propose(SendProposal(
        user_id=USER, channel="slack", recipient="C9", body="HELLO-SLACK",
        purpose="standup", turn_id="t1", session_id="s1", task_id="k1"))
    wa_out = gate.propose(_proposal())
    _approve(gate, slack_out["approval_id"])
    _approve(gate, wa_out["approval_id"])
    # Slack approval against the WhatsApp conversation: refused.
    with pytest.raises(SendNotApproved):
        gate.execute(USER, slack_out["approval_id"],
                     wa_out["conversation_id"])
    # WhatsApp approval against the Slack conversation: refused.
    with pytest.raises(SendNotApproved):
        gate.execute(USER, wa_out["approval_id"],
                     slack_out["conversation_id"])
    assert stub.calls == []  # zero provider calls from either refusal
    # Neither grant was consumed: both correct executes still work,
    # each sending exactly its own approved body to its own recipient.
    slack_done = gate.execute(USER, slack_out["approval_id"],
                              slack_out["conversation_id"])
    assert slack_done["ok"] is True
    wa_done = gate.execute(USER, wa_out["approval_id"],
                           wa_out["conversation_id"])
    assert wa_done["ok"] is True
    assert len(stub.calls) == 2
    slack_call = [c for c in stub.calls if "slack.com" in c["url"]][0]
    assert slack_call["body"] == {"channel": "C9", "text": "HELLO-SLACK"}
    wa_call = [c for c in stub.calls if "pn_123" in c["url"]][0]
    assert wa_call["body"]["text"]["body"] == "Hi, your order is ready."


def test_cross_recipient_execute_refused(vault, stub):
    """Fix-round §C1, same channel: an approval for +201000000001 must
    not execute against the conversation with +201000000002."""
    wa = _wa(vault, stub)
    for phone in ("+201000000001", "+201000000002"):
        wa.opt_ins.record_opt_in(USER, phone, source="web-form")
        wa.opt_ins.record_inbound(USER, phone, now=NOW)
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.abc"}]})
    gate = _gate(vault, stub, wa)
    out1 = gate.propose(_proposal())
    out2 = gate.propose(_proposal(recipient="+201000000002",
                                  body="Hi, your other order is ready."))
    _approve(gate, out1["approval_id"])
    _approve(gate, out2["approval_id"])
    with pytest.raises(SendNotApproved):
        gate.execute(USER, out1["approval_id"], out2["conversation_id"])
    assert stub.calls == []
    assert gate.execute(USER, out1["approval_id"],
                        out1["conversation_id"])["ok"] is True
    assert stub.calls[0]["body"]["text"]["body"] == \
        "Hi, your order is ready."


def test_template_params_change_idempotency_key_and_fingerprint(vault, stub):
    """Fix-round §C2 (review D2): same template, different params, is a
    DIFFERENT send — both must go out. The old idempotency key and the
    old approval fingerprint both ignored template_params, so the
    second send was silently dropped as a 'retry' of the first."""
    wa = _wa(vault, stub, templates=("order_update",))
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.tpl"}]})
    gate = _gate(vault, stub, wa)
    # Same params re-proposed while pending reuses the whole parked
    # turn — same approval AND same conversation, no orphaned second
    # conversation and no overwritten stash…
    out_a = gate.propose(_proposal(template="order_update",
                                   template_params=["1001"], body=""))
    out_a2 = gate.propose(_proposal(template="order_update",
                                    template_params=["1001"], body=""))
    assert out_a2["approval_id"] == out_a["approval_id"]
    assert out_a2["conversation_id"] == out_a["conversation_id"]
    # …but different params are a different send with its own approval.
    out_b = gate.propose(_proposal(template="order_update",
                                   template_params=["1002"], body=""))
    assert out_b["approval_id"] != out_a["approval_id"]
    _approve(gate, out_a["approval_id"])
    _approve(gate, out_b["approval_id"])
    assert gate.execute(USER, out_a["approval_id"],
                        out_a["conversation_id"])["ok"] is True
    assert gate.execute(USER, out_b["approval_id"],
                        out_b["conversation_id"])["ok"] is True
    assert len(stub.calls) == 2
    params = [c["body"]["template"]["components"][0]["parameters"][0]["text"]
              for c in stub.calls]
    assert params == ["1001", "1002"]
    # Directly: the key itself distinguishes the params.
    k1 = wa.idempotency_key(USER, "+201000000001", "", "order_update",
                            ["1001"])
    k2 = wa.idempotency_key(USER, "+201000000001", "", "order_update",
                            ["1002"])
    k1b = wa.idempotency_key(USER, "+201000000001", "", "order_update",
                             ["1001"])
    assert k1 != k2 and k1 == k1b


def test_proposal_args_evicted_after_execute_and_when_stale(vault, stub):
    """Fix-round §m6: _PROPOSAL_ARGS must not grow for the process
    lifetime — spent on a successful execute, swept when stale."""
    wa = _wa(vault, stub)
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="web-form")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    stub.register("POST", GRAPH + "/pn_123/messages", 200,
                  {"messages": [{"id": "wamid.abc"}]})
    gate = _gate(vault, stub, wa)
    out = gate.propose(_proposal())
    assert out["approval_id"] in _PROPOSAL_ARGS
    _approve(gate, out["approval_id"])
    gate.execute(USER, out["approval_id"], out["conversation_id"])
    assert out["approval_id"] not in _PROPOSAL_ARGS
    # A parked proposal whose approval expired leaves its args behind;
    # the sweep drops them.
    out2 = gate.propose(_proposal())
    _PROPOSAL_ARGS[out2["approval_id"]]["at"] -= 3600
    assert _evict_stale_proposal_args() >= 1
    assert out2["approval_id"] not in _PROPOSAL_ARGS


def test_messenger_window_enforced_and_tag_is_the_escape(vault, stub):
    """Fix-round §m11: Messenger's 24 h window is enforced, not just
    mirrored in messaging_type. Outside the window a plain RESPONSE is
    refused at propose time (and at send time); an approved MESSAGE_TAG
    is the outside-window path."""
    vault.store(USER, "messenger", "ms-token")
    ms = MessengerConnector(user_id=USER, vault=vault, transport=stub,
                            credential_name="messenger")
    ms.opt_ins.record_opt_in(USER, "psid_1", source="test")
    stub.register("POST", "https://graph.facebook.com/v21.0/me/messages",
                  200, {"message_id": "mid.1"})
    gate = OutboundSendGate(connectors={"messenger": ms})
    # No inbound ever -> window closed -> propose refuses.
    with pytest.raises(MessengerWindowClosed):
        gate.propose(SendProposal(
            user_id=USER, channel="messenger", recipient="psid_1",
            body="hello", purpose="ping"))
    assert stub.calls == []
    # Direct send without a tag, outside the window: refused, no call.
    resp = ms.send(USER, "psid_1", text="hello", approval_id="appr_x")
    assert resp.ok is False
    assert "24 h" in resp.error
    assert stub.calls == []
    # With an approved tag, the same recipient sends MESSAGE_TAG.
    out = gate.propose(SendProposal(
        user_id=USER, channel="messenger", recipient="psid_1",
        body="hello", purpose="ping", message_tag="ACCOUNT_UPDATE"))
    _approve(gate, out["approval_id"])
    done = gate.execute(USER, out["approval_id"], out["conversation_id"])
    assert done["ok"] is True
    assert stub.calls[0]["body"]["messaging_type"] == "MESSAGE_TAG"
    assert stub.calls[0]["body"]["tag"] == "ACCOUNT_UPDATE"
    # Inside the window, a plain RESPONSE works.
    ms.opt_ins.record_inbound(USER, "psid_1", now=NOW)
    out2 = gate.propose(SendProposal(
        user_id=USER, channel="messenger", recipient="psid_1",
        body="hi again", purpose="ping2"))
    _approve(gate, out2["approval_id"])
    assert gate.execute(USER, out2["approval_id"],
                        out2["conversation_id"])["ok"] is True
    assert stub.calls[1]["body"]["messaging_type"] == "RESPONSE"


def test_followup_sent_state_is_entered(vault, stub):
    """Fix-round §m3: SENT is a real state — mark_sent goes
    PENDING → SENT, and only the delivery ack (mark_acknowledged)
    moves it to AWAITING_REPLY. A SENT conversation cannot be
    resolved yet, and it expires like an awaiting one."""
    tracker = FollowUpTracker()
    conv = tracker.start(USER, "whatsapp", "+201000000001",
                         purpose="order update", now=NOW)
    sent = tracker.mark_sent(USER, conv.conversation_id,
                             sent_message_id="wamid.abc", now=NOW + 5)
    assert sent.state is ConvState.SENT
    with pytest.raises(ValueError):
        tracker.resolve(USER, conv.conversation_id, outcome="too early")
    ack = tracker.mark_acknowledged(USER, conv.conversation_id)
    assert ack.state is ConvState.AWAITING_REPLY
    with pytest.raises(ValueError):
        tracker.mark_sent(USER, conv.conversation_id,
                          sent_message_id="wamid.abc")
    conv2 = tracker.start(USER, "whatsapp", "+201000000001",
                          purpose="second", reply_window_seconds=60,
                          now=NOW)
    tracker.mark_sent(USER, conv2.conversation_id, sent_message_id="m2",
                      now=NOW + 1)
    assert tracker.sweep_expired(USER, NOW + 120) == [conv2.conversation_id]
    assert tracker.get(USER, conv2.conversation_id).state is ConvState.EXPIRED


def test_followup_reply_match_and_resolve(vault, stub):
    tracker = FollowUpTracker()
    conv = tracker.start(USER, "whatsapp", "+201000000001",
                         purpose="order update",
                         thread_id="thread_7", now=NOW)
    tracker.mark_sent(USER, conv.conversation_id,
                      sent_message_id="wamid.abc", thread_id="thread_7",
                      now=NOW + 5)
    hit = tracker.ingest_inbound(USER, "whatsapp", thread_id="thread_7",
                                 sender="+201000000001",
                                 text="Thanks, got it!", now=NOW + 60)
    assert hit["matched"] is True
    assert hit["state"] == "replied"
    resolved = tracker.resolve(USER, conv.conversation_id,
                               outcome="customer confirmed receipt",
                               now=NOW + 120)
    assert resolved.state is ConvState.RESOLVED
    assert resolved.outcome == "customer confirmed receipt"
    assert resolved.replies[0]["text"] == "Thanks, got it!"


def test_followup_unmatched_reply_kept(vault, stub):
    tracker = FollowUpTracker()
    out = tracker.ingest_inbound(USER, "whatsapp", thread_id="unknown",
                                 sender="+20999999999", text="hello?",
                                 now=NOW)
    assert out["matched"] is False
    assert len(tracker.unmatched_for_user(USER)) == 1


def test_followup_expiry_is_terminal(vault, stub):
    tracker = FollowUpTracker()
    conv = tracker.start(USER, "messenger", "psid_9", purpose="invite",
                         reply_window_seconds=3600, now=NOW)
    tracker.mark_sent(USER, conv.conversation_id, sent_message_id="m1",
                      now=NOW + 1)
    expired = tracker.sweep_expired(USER, NOW + 7200)
    assert expired == [conv.conversation_id]
    assert tracker.get(USER, conv.conversation_id).state is ConvState.EXPIRED
    with pytest.raises(ValueError):
        tracker.resolve(USER, conv.conversation_id, outcome="too late")


def test_followup_cross_user_isolation():
    tracker = FollowUpTracker()
    conv = tracker.start(USER, "slack", "C1", purpose="standup", now=NOW)
    with pytest.raises(KeyError):
        tracker.get(OTHER, conv.conversation_id)
    assert tracker.list_for_user(OTHER) == []
