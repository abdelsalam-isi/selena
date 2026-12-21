// Bot creation — Desktop "New bot" dialog (PLAN.md §2.2, screenshots
// 81c/85): Name / Title / Description + Advanced (model / SOUL / skills /
// MCP). Skills and toolsets load read-only from the gateway; the model list
// comes from GET /v1/models. The create call goes through
// `bot_relay.roster.sync` (PARTIAL signature — params passed through
// opaquely) and the dialog says so: creation is not verified live yet.
// No provider key is ever shown or asked for here.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorState, LoadingState } from "../../components/AsyncState";
import { useOptionalSession } from "../../state/sessionContext";

interface BotCreateProps {
  onClose: () => void;
  onCreated: () => void;
  open: boolean;
}

export function BotCreate({ onClose, onCreated, open }: BotCreateProps) {
  const { t } = useTranslation();
  const session = useOptionalSession();
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [model, setModel] = useState("");
  const [soul, setSoul] = useState("");
  const [skillNames, setSkillNames] = useState<string[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [modelNames, setModelNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdNote, setCreatedNote] = useState(false);

  useEffect(() => {
    if (!open || !session) return;
    setLoading(true);
    setError(false);
    void Promise.all([session.capabilities.listSkills(), session.capabilities.listModels()])
      .then(([skills, models]) => {
        setSkillNames(skills.map((skill) => skill.name ?? "").filter(Boolean));
        setModelNames(models.map((m) => m.id ?? m.name ?? "").filter(Boolean));
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [open, session]);

  if (!open) return null;

  const submit = async (): Promise<void> => {
    if (!session || !name.trim() || creating) return;
    setCreating(true);
    setError(false);
    try {
      // deliver/settle/outbox are UNVERIFIED — they are NOT called here.
      // roster.sync is PARTIAL: the new bot is passed through opaquely.
      await session.bots.rosterSync([
        {
          description: description.trim(),
          model: model || undefined,
          name: name.trim(),
          skills: selectedSkills,
          soul: soul.trim() || undefined,
          title: title.trim() || name.trim(),
        },
      ]);
      setCreatedNote(true);
      onCreated();
    } catch {
      setError(true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian/80"
      role="dialog"
      aria-modal="true"
      aria-label={t("bots.createTitle")}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border-gold bg-surface-raised p-5 shadow-lg">
        <h2 className="font-display text-heading font-bold text-gold-light">
          {t("bots.createTitle")}
        </h2>
        <p className="mt-1 rounded-md border border-border-gold bg-warning-bg px-3 py-1.5 text-small text-warning">
          {t("bots.createUnverified")}
        </p>
        {loading ? (
          <LoadingState />
        ) : error ? (
          <ErrorState messageKey="bots.loadError" onRetry={onClose} />
        ) : (
          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label className="flex flex-col gap-1 text-small">
              {t("bots.createName")}
              <input
                autoFocus
                className="rounded-md border border-border bg-surface px-3 py-2 text-body text-text"
                onChange={(event) => setName(event.target.value)}
                required
                value={name}
              />
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t("bots.createBotTitle")}
              <input
                className="rounded-md border border-border bg-surface px-3 py-2 text-body text-text"
                onChange={(event) => setTitle(event.target.value)}
                value={title}
              />
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t("bots.createDescription")}
              <textarea
                className="rounded-md border border-border bg-surface px-3 py-2 text-body text-text"
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                value={description}
              />
            </label>
            <button
              aria-expanded={advanced}
              className="self-start text-small font-semibold text-gold-light"
              onClick={() => setAdvanced(!advanced)}
              type="button"
            >
              {t("bots.advanced")} {advanced ? "▾" : "▸"}
            </button>
            {advanced ? (
              <div className="flex flex-col gap-3 rounded-md border border-border p-3">
                <label className="flex flex-col gap-1 text-small">
                  {t("bots.model")}
                  <select
                    className="rounded-md border border-border bg-surface px-2 py-2 text-body text-text"
                    onChange={(event) => setModel(event.target.value)}
                    value={model}
                  >
                    <option value="">{t("sessions.modelPlaceholder")}</option>
                    {modelNames.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-small">
                  {t("bots.soul")}
                  <textarea
                    className="rounded-md border border-border bg-surface px-3 py-2 font-mono text-small text-text"
                    onChange={(event) => setSoul(event.target.value)}
                    rows={3}
                    value={soul}
                  />
                </label>
                <fieldset>
                  <legend className="text-small">{t("bots.skills")}</legend>
                  {skillNames.length === 0 ? (
                    <p className="text-small text-text-faint">{t("common.none")}</p>
                  ) : (
                    <ul className="mt-1 flex flex-wrap gap-1.5">
                      {skillNames.map((skill) => (
                        <li key={skill}>
                          <button
                            aria-pressed={selectedSkills.includes(skill)}
                            className={`rounded-full border px-2 py-1 text-small ${
                              selectedSkills.includes(skill)
                                ? "border-border-gold-bright bg-warning-bg text-gold-light"
                                : "border-border text-text-muted"
                            }`}
                            onClick={() =>
                              setSelectedSkills((current) =>
                                current.includes(skill)
                                  ? current.filter((s) => s !== skill)
                                  : [...current, skill],
                              )
                            }
                            type="button"
                          >
                            {skill}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </fieldset>
                <p className="text-small text-text-faint">
                  {t("bots.mcp")}: {t("page.notConnectedNote")}
                </p>
              </div>
            ) : null}
            {createdNote ? (
              <p className="text-small text-success" role="status">
                {t("bots.createdNote")}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button className="ghost-button" onClick={onClose} type="button">
                {t("common.cancel")}
              </button>
              <button className="gold-button" disabled={!name.trim() || creating} type="submit">
                {creating ? t("bots.creating") : t("bots.create")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
