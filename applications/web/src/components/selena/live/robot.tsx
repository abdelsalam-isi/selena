// ═══════════════════════════════════════════════════════════════════
// روبوت سيلينا ثلاثي الأبعاد (react-three-fiber) — جسم كبير (~٥٥٪ من
// ارتفاع الشاشة)، رأس فيزور لامع بعيون سيان متوهجة + فم إيكولايزر،
// صدر أبيض بيرل بشعار S المتدرج، إيدين ميتن عايمة، وحلقة hover.
// كل الأنيميشن في useFrame (مفيش setState لكل فريم):
// عوم خامل · تنفس · رمشة كل ٣-٥ ثواني · ميلان رأس · نبض الشعار ·
// حالات listening/thinking/speaking · مشاعر · إيماءات · نظرة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useRef, type RefObject } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import * as THREE from "three";

export type RobotState = "idle" | "listening" | "thinking" | "speaking" | "singing";

export interface RobotDriver {
  state: RobotState;
  emotion: string;
  gesture: string;
  gaze: string;
  level: number; // 0..1 mic loudness (listening)
}

export type RobotDriverRef = RefObject<RobotDriver>;

const CYAN = new THREE.Color("#22d3ee");
const VIOLET = new THREE.Color("#a78bfa");
const AMBER = new THREE.Color("#fbbf24");
const SLATE = new THREE.Color("#94a3b8");

// مواد المشهد — مواد وحدة (module singletons) بتتعدل كل فريم داخل
// useFrame — دي طريقة three.js الرسمية للأنيميشن
const EYES_MAT = new THREE.MeshStandardMaterial({
  color: "#062a33",
  emissive: new THREE.Color("#22d3ee"),
  emissiveIntensity: 1.4,
  roughness: 0.25,
});
const RING_MAT = new THREE.MeshStandardMaterial({
  color: "#0a2530",
  emissive: new THREE.Color("#22d3ee"),
  emissiveIntensity: 0.9,
  transparent: true,
  opacity: 0.85,
  roughness: 0.4,
});
const EMBLEM_TEX = makeEmblemTexture();
const GLOW_TEX = makeGlowTexture();
const EMBLEM_MAT = new THREE.MeshStandardMaterial({
  map: EMBLEM_TEX ?? undefined,
  emissiveMap: EMBLEM_TEX ?? undefined,
  emissive: new THREE.Color("#ffffff"),
  emissiveIntensity: 0.55,
  transparent: true,
  roughness: 0.5,
});

const EMOTION_COLOR: Record<string, THREE.Color> = {
  happy: CYAN,
  excited: CYAN,
  thinking: VIOLET,
  confused: AMBER,
  concerned: AMBER,
  serious: SLATE,
  empathetic: CYAN,
  neutral: SLATE,
};

const GESTURE_DURATION: Record<string, number> = {
  nod: 1.1,
  shake_head: 1.2,
  wave: 1.6,
  point: 1.0,
  celebrate: 1.8,
  explain: 2.0,
  think: 2.4,
  reassure: 1.6,
};

// ─── canvas textures ──────────────────────────────────────────────
function makeEmblemTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, "#a78bfa");
  grad.addColorStop(1, "#22d3ee");
  ctx.font = "bold 200px system-ui, -apple-system, \"Segoe UI\", Roboto, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = grad;
  ctx.fillText("S", 128, 142);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

function makeGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
  grad.addColorStop(0, "rgba(94,234,212,0.55)");
  grad.addColorStop(0.45, "rgba(167,139,250,0.28)");
  grad.addColorStop(1, "rgba(167,139,250,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

// ─── the robot ────────────────────────────────────────────────────
function Robot({ driver }: { driver: RobotDriverRef }) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const eyesGroup = useRef<THREE.Group>(null);
  const mouthGroup = useRef<THREE.Group>(null);
  const handR = useRef<THREE.Group>(null); // x-positive
  const handL = useRef<THREE.Group>(null); // x-negative
  const ring = useRef<THREE.Mesh>(null);
  const orbit = useRef<THREE.Mesh>(null);

  // persistent animation scratch (never setState per frame)
  const anim = useRef({
    headYaw: 0,
    headPitch: 0,
    blinkAt: 2.5,
    blinkStart: -10,
    lastSeenGesture: "none", // آخر قيمة إشارة من السوكت — بدون تعديل الـ prop
    played: "none", // الإيماءة اللي بتشتغل دلوقتي
    gestureStart: 0,
    tmpColor: new THREE.Color(),
    handLHome: new THREE.Vector3(-0.98, 1.28, 0.12),
    handRHome: new THREE.Vector3(0.98, 1.28, 0.12),
    target: new THREE.Vector3(),
  });

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const d = driver.current;
    const a = anim.current;
    const dt = Math.min(delta, 0.05);

    // ── idle float + breathing + speaking bob ──
    let y = Math.sin(t * 1.1) * 0.15;
    let bounce = 0;
    if (d?.state === "speaking") y += Math.sin(t * 5.5) * 0.035;
    if (d?.state === "singing") y += Math.sin(t * 3.2) * 0.055; // تمايل غنائي أوسع وأبطأ
    if (root.current) {
      const breathe = 1 + Math.sin(t * 1.8) * 0.012;
      root.current.position.y = -1.4 + y;
      root.current.scale.set(breathe, 1 + Math.sin(t * 1.8) * 0.018, breathe);
    }

    // ── gesture clip bookkeeping (plays once per new signal, no prop mutation) ──
    const gesture = d?.gesture ?? "none";
    if (gesture !== a.lastSeenGesture) {
      a.lastSeenGesture = gesture;
      a.played = gesture;
      a.gestureStart = t;
    }
    const gElapsed = t - a.gestureStart;
    const gDur = GESTURE_DURATION[a.played] ?? 1.2;
    const gActive = a.played !== "none" && gElapsed < gDur;
    if (a.played !== "none" && gElapsed >= gDur) {
      a.played = "none";
    }
    if (a.played === "celebrate") bounce = Math.abs(Math.sin(gElapsed * 6)) * 0.22;

    // ── head: sway + gaze lerp + nod/shake ──
    const gaze = d?.gaze ?? "user";
    let yawTarget = 0;
    let pitchTarget = 0;
    if (gaze === "left") yawTarget = 0.55;
    else if (gaze === "right") yawTarget = -0.55;
    else if (gaze === "screen") pitchTarget = 0.16;
    if (gActive) {
      if (a.played === "nod") pitchTarget += Math.sin(gElapsed * 11) * 0.24;
      else if (a.played === "shake_head") yawTarget += Math.sin(gElapsed * 14) * 0.38;
      else if (a.played === "think") pitchTarget += 0.12;
    }
    a.headYaw += (yawTarget - a.headYaw) * Math.min(1, dt * 5);
    a.headPitch += (pitchTarget - a.headPitch) * Math.min(1, dt * 5);
    if (head.current) {
      head.current.rotation.y = a.headYaw + Math.sin(t * 0.6) * 0.07;
      head.current.rotation.x = a.headPitch + Math.sin(t * 0.43) * 0.03;
    }
    if (eyesGroup.current) {
      eyesGroup.current.position.x = a.headYaw * 0.07;
    }

    // ── blink (every 3-5s) ──
    if (t > a.blinkAt) {
      a.blinkStart = t;
      a.blinkAt = t + 3 + Math.random() * 2;
    }
    const blinkAge = t - a.blinkStart;
    const blinkScale = blinkAge < 0.13 ? 0.08 : 1;
    if (eyesGroup.current) eyesGroup.current.scale.y = blinkScale;

    // ── eye/emblem color: emotion × state ──
    let color: THREE.Color = CYAN;
    if (d?.state === "thinking") color = VIOLET;
    else if (d?.state === "listening") color = CYAN;
    else if (d?.state === "singing") color = AMBER; // 🎵 وضع الغناء — عيون كهرمانية
    else if (d?.emotion && EMOTION_COLOR[d.emotion]) color = EMOTION_COLOR[d.emotion];
    if (!d || (d.state === "idle" && !EMOTION_COLOR[d.emotion])) {
      // friendly/default → slow violet↔cyan gradient drift
      const k = (Math.sin(t * 0.7) + 1) / 2;
      a.tmpColor.copy(VIOLET).lerp(CYAN, k);
      color = a.tmpColor;
    }
    let intensity = 1.35;
    if (d?.state === "listening") intensity = 2.6;
    else if (d?.state === "thinking") intensity = 1.7;
    else if (d?.state === "speaking") intensity = 1.9;
    else if (d?.state === "singing") intensity = 2.4; // نبض غنائي أعلى
    if (blinkScale < 1) intensity *= 0.25;
    EYES_MAT.emissive.lerp(color, Math.min(1, dt * 6));
    EYES_MAT.emissiveIntensity = intensity;

    // emblem pulse
    EMBLEM_MAT.emissiveIntensity = 0.45 + Math.sin(t * 2.2) * 0.22;

    // ── mouth equalizer (speaking) ──
    if (mouthGroup.current) {
      const bars = mouthGroup.current.children;
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        const speaking = d?.state === "speaking";
        const amp = speaking
          ? 0.5 + Math.abs(Math.sin(t * 9 + i * 1.7)) * 1.9
          : 0.45;
        bar.scale.y = amp;
      }
    }

    // ── hover ring: pulse / listening level ──
    if (ring.current) {
      const level = d?.state === "listening" ? Math.max(0.08, d.level ?? 0.15) : 0.35;
      const s = 1 + level * 0.4 + Math.sin(t * 1.6) * 0.03;
      ring.current.scale.set(s, s, 1);
      RING_MAT.emissive.lerp(color, Math.min(1, dt * 5));
      RING_MAT.emissiveIntensity = 0.7 + level * 2.2;
      RING_MAT.opacity = 0.75 + Math.sin(t * 1.6) * 0.1;
    }

    // ── thinking orbit ring above head ──
    if (orbit.current) {
      const show = d?.state === "thinking";
      orbit.current.visible = show;
      if (show) {
        orbit.current.rotation.z += dt * 1.4;
        orbit.current.rotation.x = Math.PI / 2.15 + Math.sin(t * 0.9) * 0.12;
        orbit.current.position.y = 3.28 + Math.sin(t * 1.4) * 0.05;
      }
    }

    // ── hands: idle float + gesture clips ──
    const applyHand = (
      g: THREE.Group | null,
      home: THREE.Vector3,
      side: 1 | -1,
      phase: number
    ) => {
      if (!g) return;
      a.target.copy(home);
      a.target.y += Math.sin(t * 1.3 + phase) * 0.06 + bounce;
      let rotZ = Math.sin(t * 1.1 + phase) * 0.08;
      let rotX = 0;
      if (gActive) {
        const k = Math.min(1, gElapsed / Math.min(0.35, gDur)); // ease-in
        const out = Math.min(1, (gDur - gElapsed) / 0.3); // ease-out
        const w = Math.min(k, out);
        switch (a.played) {
          case "wave":
            if (side === 1) {
              a.target.set(1.15, 2.35 + Math.sin(gElapsed * 8) * 0.16, 0.3);
              rotZ = -0.9 + Math.sin(gElapsed * 8) * 0.35;
            }
            break;
          case "point":
            if (side === 1) {
              a.target.set(0.55, 1.75, 0.85);
              rotX = -0.5;
            }
            break;
          case "celebrate":
            a.target.set(side * 1.05, 2.45 + Math.sin(gElapsed * 5 + phase) * 0.1, 0.15);
            rotZ = side * -0.5;
            break;
          case "explain":
            if (side === 1) {
              a.target.set(
                0.7 + Math.sin(gElapsed * 3.2) * 0.22,
                1.85 + Math.sin(gElapsed * 2.1) * 0.12,
                0.55
              );
              rotZ = -0.4 + Math.sin(gElapsed * 3.2) * 0.2;
            }
            break;
          case "think":
            if (side === 1) {
              a.target.set(0.28, 2.28, 0.42);
              rotZ = -0.55;
            }
            break;
          case "reassure":
            a.target.set(side * 0.78, 1.6 + w * 0.12, 0.62);
            rotZ = side * -0.25;
            break;
          default:
            break;
        }
      }
      g.position.lerp(a.target, Math.min(1, dt * 8));
      g.rotation.z += (rotZ - g.rotation.z) * Math.min(1, dt * 8);
      g.rotation.x += (rotX - g.rotation.x) * Math.min(1, dt * 8);
    };
    applyHand(handR.current, a.handRHome, 1, 0);
    applyHand(handL.current, a.handLHome, -1, 2.1);
  });

  return (
    <group ref={root} position={[0, -1.4, 0]}>
      {/* soft radial glow beneath */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.6, 3.6]} />
        <meshBasicMaterial
          map={GLOW_TEX ?? undefined}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* hover ring */}
      <mesh ref={ring} position={[0, 0.07, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.82, 0.03, 12, 64]} />
        <primitive object={RING_MAT} attach="material" />
      </mesh>

      <group ref={body}>
        {/* chest — white pearl with rounded box */}
        <RoundedBox args={[1.06, 1.35, 0.98]} radius={0.34} smoothness={5} position={[0, 1.32, 0]}>
          <meshPhysicalMaterial
            color="#eef1f8"
            roughness={0.32}
            metalness={0.08}
            clearcoat={0.7}
            clearcoatRoughness={0.25}
          />
        </RoundedBox>

        {/* gradient S emblem on the chest */}
        <mesh position={[0, 1.28, 0.5]} material={EMBLEM_MAT}>
          <planeGeometry args={[0.62, 0.62]} />
        </mesh>

        {/* rounded shoulders */}
        <mesh position={[-0.66, 1.86, 0]}>
          <sphereGeometry args={[0.23, 24, 24]} />
          <meshPhysicalMaterial color="#e7ebf4" roughness={0.35} clearcoat={0.5} />
        </mesh>
        <mesh position={[0.66, 1.86, 0]}>
          <sphereGeometry args={[0.23, 24, 24]} />
          <meshPhysicalMaterial color="#e7ebf4" roughness={0.35} clearcoat={0.5} />
        </mesh>

        {/* hips */}
        <RoundedBox args={[0.8, 0.5, 0.72]} radius={0.22} smoothness={4} position={[0, 0.52, 0]}>
          <meshPhysicalMaterial color="#dfe4ef" roughness={0.38} clearcoat={0.4} />
        </RoundedBox>

        {/* ── head — glossy dark visor ── */}
        <group ref={head} position={[0, 2.52, 0]}>
          <mesh scale={[1, 0.94, 0.96]}>
            <sphereGeometry args={[0.44, 40, 40]} />
            <meshPhysicalMaterial
              color="#05070d"
              roughness={0.12}
              metalness={0.55}
              clearcoat={1}
              clearcoatRoughness={0.08}
            />
          </mesh>
          {/* ears */}
          <mesh position={[-0.42, 0, 0]}>
            <cylinderGeometry args={[0.07, 0.07, 0.06, 20]} />
            <meshStandardMaterial color="#1a2334" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0.42, 0, 0]} rotation={[0, 0, Math.PI]}>
            <cylinderGeometry args={[0.07, 0.07, 0.06, 20]} />
            <meshStandardMaterial color="#1a2334" roughness={0.4} metalness={0.5} />
          </mesh>

          {/* eyes */}
          <group ref={eyesGroup}>
            <mesh position={[-0.16, 0.05, 0.365]} material={EYES_MAT}>
              <sphereGeometry args={[0.072, 20, 20]} />
            </mesh>
            <mesh position={[0.16, 0.05, 0.365]} material={EYES_MAT}>
              <sphereGeometry args={[0.072, 20, 20]} />
            </mesh>
          </group>

          {/* mouth equalizer bar */}
          <group ref={mouthGroup} position={[0, -0.17, 0.36]}>
            {[-0.14, -0.07, 0, 0.07, 0.14].map((x) => (
              <mesh key={x} position={[x, 0, 0]}>
                <boxGeometry args={[0.05, 0.016, 0.02]} />
                <meshStandardMaterial
                  color="#06202a"
                  emissive="#22d3ee"
                  emissiveIntensity={1.1}
                  roughness={0.3}
                />
              </mesh>
            ))}
          </group>
        </group>

        {/* thinking orbit ring (visible while thinking) */}
        <mesh ref={orbit} position={[0, 3.28, 0]} visible={false}>
          <torusGeometry args={[0.5, 0.018, 10, 48]} />
          <meshStandardMaterial
            color="#2a1f4d"
            emissive="#a78bfa"
            emissiveIntensity={1.6}
            transparent
            opacity={0.9}
          />
        </mesh>

        {/* floating mitten hands */}
        <group ref={handR} position={[0.98, 1.28, 0.12]}>
          <mesh>
            <sphereGeometry args={[0.19, 24, 24]} />
            <meshPhysicalMaterial color="#e7ebf4" roughness={0.33} clearcoat={0.6} />
          </mesh>
          <mesh position={[0, -0.16, 0]} scale={[1, 0.82, 1]}>
            <sphereGeometry args={[0.12, 20, 20]} />
            <meshStandardMaterial color="#cdd6e6" roughness={0.4} />
          </mesh>
        </group>
        <group ref={handL} position={[-0.98, 1.28, 0.12]}>
          <mesh>
            <sphereGeometry args={[0.19, 24, 24]} />
            <meshPhysicalMaterial color="#e7ebf4" roughness={0.33} clearcoat={0.6} />
          </mesh>
          <mesh position={[0, -0.16, 0]} scale={[1, 0.82, 1]}>
            <sphereGeometry args={[0.12, 20, 20]} />
            <meshStandardMaterial color="#cdd6e6" roughness={0.4} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

// ─── scene wrapper ────────────────────────────────────────────────
export function RobotScene({ driver }: { driver: RobotDriverRef }) {
  return (
    <Canvas
      dpr={[0.8, 1.25]}
      camera={{ position: [0, 0, 5.2], fov: 42 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ touchAction: "none" }}
      aria-label="روبوت سيلينا المتحرك"
    >
      <ambientLight intensity={0.6} />
      <directionalLight position={[3, 5, 4]} intensity={1.1} />
      <pointLight position={[-3.5, 1.5, 3]} intensity={26} color="#a78bfa" distance={12} />
      <pointLight position={[3.5, -1, 2.5]} intensity={16} color="#22d3ee" distance={10} />
      <Robot driver={driver} />
    </Canvas>
  );
}

export default RobotScene;
