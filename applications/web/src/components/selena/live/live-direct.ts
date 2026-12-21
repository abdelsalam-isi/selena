// ═══════════════════════════════════════════════════════════════════
// عميل Gemini Live المباشر (candidate-only) — اتصال WebSocket مباشر من
// المتصفح إلى Google Live API عبر توكن مؤقت (ephemeral) يُسكّ من مسار
// /selena/api/live/ephemeral على الخادم. المفتاح الرئيسي لا يصل أبدًا
// إلى المتصفح: المتصفح يرى فقط التوكن قصير العمر أحادي الاستخدام
// والمقيّد بإعداد مقفول (model + system instruction + tools فارغة).
//
// البروتوكول (من مرجع Live API الرسمي):
//   WS: wss://generativelanguage.googleapis.com/ws/.../BidiGenerateContentConstrained?access_token=<ephemeral>
//   setup: { setup: { model, generationConfig: { responseModalities: ["AUDIO"],
//     speechConfig }, inputAudioTranscription: {}, outputAudioTranscription: {} } }
//   إرسال: { realtimeInput: { audio: { data: base64, mimeType: "audio/pcm;rate=16000" } } }
//   استقبال: serverContent.modelTurn.parts[].inlineData { data, mimeType: "audio/pcm;rate=24000" }
//            + serverContent.inputTranscription/outputTranscription
//            + serverContent.interrupted (مقاطعة: أوقف التشغيل وصفّي الطابور)
//            + serverContent.turnComplete / setupComplete / goAway
// الصوت: التقاط 16kHz أحادي PCM16 (AudioWorklet مع تراجع ScriptProcessor)،
// وتشغيل 24kHz أحادي PCM16 بجدولة متتابعة أثناء التوليد (لا انتظار لاكتمال
// الرد). TTFA يُقاس هنا: من أول إطار ميك إلى أول مقطع صوت، ومن setupComplete
// إلى أول مقطع صوت — ويُبلَّغ عبر onFirstAudio. قيم TTFA مع خادم وهمي
// (mock) هي قياس خط أنابيب فقط، وليست سرعة Google الحقيقية.
// ═══════════════════════════════════════════════════════════════════

export type DirectLiveState = "idle" | "listening" | "thinking" | "speaking" | "done" | "error";

export interface DirectLiveCallbacks {
  onState?: (s: DirectLiveState) => void;
  onTranscript?: (role: "user" | "assistant", text: string) => void;
  onFirstAudio?: (ttfa: { fromFirstMicMs: number | null; fromSetupMs: number | null }) => void;
  onError?: (message: string) => void;
  onClose?: () => void;
}

export const LIVE_CONSTRAINED_WS =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

const WORKLET_SRC = `
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = [];
    this._inRate = sampleRate;
    this._outRate = 16000;
    this._ratio = this._inRate / this._outRate;
    this._acc = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      this._acc += 1;
      if (this._acc >= this._ratio) {
        this._acc -= this._ratio;
        const v = Math.max(-1, Math.min(1, input[i]));
        this._buf.push(v < 0 ? v * 0x8000 : v * 0x7fff);
      }
    }
    if (this._buf.length >= 2048) {
      const chunk = new Int16Array(this._buf);
      this._buf = [];
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
`;

function b64encode(bytes: Uint8Array): string {
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CH)) as number[]);
  }
  return btoa(s);
}

export class DirectLiveClient {
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private micNode: AudioWorkletNode | ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private playCtx: AudioContext | null = null;
  private playSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private firstMicAt: number | null = null;
  private setupAt: number | null = null;
  private setupTimer: ReturnType<typeof setTimeout> | null = null;
  private setupReceived = false;
  private firstAudioReported = false;
  private closed = false;
  // Phase B: manual-cut latch — cutAudio() must silence the REST of a
  // streaming reply, not just the sources already playing: the server
  // keeps sending modelTurn audio parts after a local cut, and each
  // part used to re-schedule playback, so "سكّتها" only muted ~half a
  // second. While latched, incoming parts are dropped; the latch clears
  // on turnComplete / server interruption / sendText (next turn).
  private cutLatched = false;
  private userText = "";
  private assistantText = "";

  constructor(
    private token: string,
    private wsUrl: string,
    private model: string,
    private voice: string,
    private cb: DirectLiveCallbacks,
  ) {}

  connect() {
    const url = `${this.wsUrl}?access_token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    // Phase B: setup timeout — if Google never confirms setup, fail
    // loudly (live-view falls back to the engine) instead of hanging.
    this.setupReceived = false;
    this.setupTimer = setTimeout(() => {
      if (!this.setupReceived && !this.closed) {
        this.closed = true;
        try {
          ws.close();
        } catch {
          // already closed
        }
        this.cb.onError?.("تعذر إتمام الاتصال بخدمة الصوت المباشر — جرّب تاني");
      }
    }, 15000);
    ws.onopen = () => {
      // ملاحظة بروتوكول مثبتة بخطأ خادم حقيقي (1007): حقول النسخ
      // input/outputAudioTranscription تعيش على مستوى setup نفسه،
      // وليست داخل generationConfig — وضعها هناك يرفضه الخادم بـ
      // "Cannot find field". (أما في التوكن المقفول فهي على مستوى
      // LiveConnectConfig، وهو شكل SDK المختلف — لا تخلط بينهما.)
      ws.send(
        JSON.stringify({
          setup: {
            model: this.model,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.voice } } },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }),
      );
    };
    ws.onmessage = async (ev) => {
      // تنبيه مثبت بالاختبار: خادم Google يرسل بعض الإطارات ثنائية
      // (Blob) رغم أن محتواها JSON — قراءتها كسلسلة نصية مباشرة
      // ("[object Blob]") تُفشل التحليل وتُضيّع setupComplete والصوت.
      // لذلك: Blob → text() أولًا، ثم JSON.parse.
      try {
        let payload: unknown = ev.data;
        if (typeof Blob !== "undefined" && payload instanceof Blob) payload = await payload.text();
        this.handleMessage(JSON.parse(String(payload)));
      } catch {
        // إطار غير JSON — يُتجاهل
      }
    };
    ws.onerror = () => {
      if (!this.closed) this.cb.onError?.("تعذر الاتصال بخدمة الصوت المباشر");
    };
    ws.onclose = () => {
      if (!this.closed) this.cb.onClose?.();
    };
  }

  private handleMessage(msg: Record<string, unknown>) {
    if (msg.setupComplete) {
      this.setupReceived = true;
      if (this.setupTimer) {
        clearTimeout(this.setupTimer);
        this.setupTimer = null;
      }
      this.setupAt = performance.now();
      this.cb.onState?.("listening");
      return;
    }
    const sc = msg.serverContent as Record<string, unknown> | undefined;
    if (!sc) return;
    if (sc.interrupted) {
      this.stopPlayback();
      this.cutLatched = false;
      this.cb.onState?.("listening");
      return;
    }
    const it = sc.inputTranscription as { text?: string } | undefined;
    if (it?.text) {
      this.userText += it.text;
      this.cb.onTranscript?.("user", this.userText);
      this.cb.onState?.("thinking");
    }
    const ot = sc.outputTranscription as { text?: string } | undefined;
    if (ot?.text) {
      this.assistantText += ot.text;
      this.cb.onTranscript?.("assistant", this.assistantText);
    }
    const turn = sc.modelTurn as { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } | undefined;
    const parts = turn?.parts ?? [];
    for (const part of parts) {
      const inline = part.inlineData;
      // Phase B: after a manual cut, dropped parts must not re-assert
      // the "speaking" UI state either (else the mute button and the
      // speaking pill stay visible while nothing is audible).
      if (inline?.data && !this.cutLatched) {
        this.cb.onState?.("speaking");
        this.reportFirstAudio();
        void this.playPcm(inline.data);
      }
    }
    if (sc.turnComplete) {
      this.userText = "";
      this.assistantText = "";
      this.cutLatched = false;
      this.cb.onState?.("done");
    }
  }

  private reportFirstAudio() {
    if (this.firstAudioReported) return;
    this.firstAudioReported = true;
    const now = performance.now();
    this.cb.onFirstAudio?.({
      fromFirstMicMs: this.firstMicAt != null ? Math.round(now - this.firstMicAt) : null,
      fromSetupMs: this.setupAt != null ? Math.round(now - this.setupAt) : null,
    });
  }

  private async playPcm(b64: string) {
    // Phase B: drop parts that arrive after a manual cut (see cutLatched).
    if (this.cutLatched) return;
    try {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const samples = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2));
      const ctx = this.playCtx ?? new AudioContext({ sampleRate: 24000 });
      this.playCtx = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      // Phase B: re-check the cut latch after the await — parts that
      // entered playPcm before a cut must not schedule once resumed.
      if (this.cutLatched) return;
      const buf = ctx.createBuffer(1, samples.length, 24000);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < samples.length; i++) ch[i] = samples[i] / 32768;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const t = Math.max(ctx.currentTime + 0.02, this.nextPlayTime || ctx.currentTime + 0.02);
      src.start(t);
      this.nextPlayTime = t + buf.duration;
      this.playSources.push(src);
      src.onended = () => {
        this.playSources = this.playSources.filter((s) => s !== src);
      };
    } catch {
      // مقطع صوت تالف — يُتخطى ويكمل الباقي
    }
  }

  private stopPlayback() {
    for (const s of this.playSources) {
      try {
        s.stop();
      } catch {
        // متوقف أصلًا
      }
    }
    this.playSources = [];
    this.nextPlayTime = 0;
  }

  async startMic() {
    if (this.micNode) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.stream = stream;
    const ctx = new AudioContext();
    this.audioCtx = ctx;
    // LIVEFIX (mic-resume): an AudioContext created after the async mint
    // can start suspended (autoplay policy) — the worklet then never
    // receives samples and Google hears silence, so the call never
    // replies. Resume explicitly, mirroring playPcm.
    if (ctx.state === "suspended") await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    this.sourceNode = src;
    const send = (pcm: ArrayBuffer) => {
      if (this.firstMicAt == null) this.firstMicAt = performance.now();
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            realtimeInput: { audio: { data: b64encode(new Uint8Array(pcm)), mimeType: "audio/pcm;rate=16000" } },
          }),
        );
      }
    };
    try {
      const blob = new Blob([WORKLET_SRC], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, "pcm-capture");
      node.port.onmessage = (e) => send(e.data as ArrayBuffer);
      src.connect(node);
      this.micNode = node;
    } catch {
      // تراجع: ScriptProcessor (مهمل لكنه يعمل في كل المتصفحات)
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const ratio = ctx.sampleRate / 16000;
      let acc = 0;
      proc.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const out: number[] = [];
        for (let i = 0; i < input.length; i++) {
          acc += 1;
          if (acc >= ratio) {
            acc -= ratio;
            const v = Math.max(-1, Math.min(1, input[i]));
            out.push(v < 0 ? v * 0x8000 : v * 0x7fff);
          }
        }
        if (out.length) send(new Int16Array(out).buffer);
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      this.micNode = proc;
    }
  }

  /** قطع التشغيل محليًا (زر "سكّتها") — المقاطعة الصوتية الحقيقية تأتي من
      نشاط صوت المستخدم نفسه عبر VAD الخادم (START_OF_ACTIVITY_INTERRUPTS). */
  cutAudio() {
    this.cutLatched = true;
    this.stopPlayback();
  }

  sendText(text: string) {
    // A typed message starts a new turn — a stale cut must not mute it.
    this.cutLatched = false;
    if (this.ws?.readyState === WebSocket.OPEN && text.trim()) {
      this.ws.send(
        JSON.stringify({
          clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true },
        }),
      );
    }
  }

  close() {
    this.closed = true;
    if (this.setupTimer) {
      clearTimeout(this.setupTimer);
      this.setupTimer = null;
    }
    try {
      this.ws?.close();
    } catch {
      // مغلق أصلًا
    }
    this.ws = null;
    this.stopPlayback();
    try {
      (this.micNode as AudioWorkletNode | null)?.disconnect();
      (this.micNode as ScriptProcessorNode | null)?.disconnect?.();
    } catch {
      // متوقف أصلًا
    }
    this.micNode = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.audioCtx?.close().catch(() => undefined);
    this.audioCtx = null;
    void this.playCtx?.close().catch(() => undefined);
    this.playCtx = null;
  }
}
