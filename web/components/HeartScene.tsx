"use client";

import { Environment, Lightformer, Line, OrbitControls, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import * as THREE from "three";
import { BEFORE } from "@/lib/beats";
import { clock } from "@/lib/clock";
import { CLASSES, FS, inText, LEADS } from "@/lib/ecg";
import { useStore } from "@/lib/store";
import { Anchors } from "./Anchors";

const MODEL = "/models3d/heart.glb";
const CENTRE = new THREE.Vector3(0.037, 0.445, -0.057), SCALE = 26;

/** Schematic lead positions: limb leads as directions in the frontal plane, chest leads around the front. */
const limb = (degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(a) * 2.5, -Math.sin(a) * 2.5, 0);
};
export const LEAD_POINTS = [
  limb(0), limb(60), limb(120), limb(-150), limb(-30), limb(90),
  new THREE.Vector3(-0.85, 0.15, 1.75), new THREE.Vector3(-0.1, 0.15, 1.95), new THREE.Vector3(0.7, -0.2, 1.9),
  new THREE.Vector3(1.3, -0.65, 1.6), new THREE.Vector3(1.9, -0.7, 1.0), new THREE.Vector3(2.6, -0.75, -0.1),
];

/** Resting parts are plaster grey. A chamber turns red while it contracts. */
const ACTIVE = new THREE.Color("#e3122a");
function tint(name: string): [string, number] {
  if (/valve|papillary/.test(name)) return ["#ffffff", 0];
  if (/septum/.test(name)) return ["#b5b5b5", 1];
  if (/left_ventricle/.test(name)) return ["#c9c9c9", 1];
  if (/right_ventricle/.test(name)) return ["#dadada", 1];
  if (/left/.test(name)) return ["#cfcfcf", -1];
  return ["#e4e4e4", -1];
}

/** Contraction from 0 to 1. Atria lead the QRS, ventricles follow it. */
function squeeze(t: number, beats: number[], chamber: number) {
  let value = 0;
  for (const b of beats) {
    const d = t - b / FS;
    const [from, length] = chamber > 0 ? [-0.02, 0.36] : [-0.2, 0.2];
    if (chamber !== 0 && d > from && d < from + length) value = Math.max(value, Math.sin((Math.PI * (d - from)) / length));
  }
  return value;
}

function Heart({ glass, own }: { glass: boolean; own?: number[] }) {
  const { nodes } = useGLTF(MODEL, false, true);
  const open = useStore((s) => s.ecg?.rhythm.beats), beats = own ?? open;
  const parts = useMemo(() => {
    const found: { key: string; geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; middle: THREE.Vector3; colour: string; chamber: number }[] = [];
    Object.values(nodes).forEach((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.updateWorldMatrix(true, false);
      mesh.geometry.computeBoundingBox();
      const middle = mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
      const [colour, chamber] = tint(`${mesh.name} ${mesh.parent?.name ?? ""}`);
      found.push({ key: mesh.uuid, geometry: mesh.geometry, matrix: mesh.matrixWorld.clone(), middle, colour, chamber });
    });
    return found;
  }, [nodes]);
  const groups = useRef<(THREE.Group | null)[]>([]), skins = useRef<(THREE.MeshPhysicalMaterial | null)[]>([]);
  const rest = useMemo(() => parts.map((p) => new THREE.Color(p.colour)), [parts]);
  useFrame(() => {
    parts.forEach((p, i) => {
      const work = squeeze(clock.t, beats ?? [], p.chamber), s = 1 - 0.085 * work;
      skins.current[i]?.color.lerpColors(rest[i], ACTIVE, Math.min(1, work * 1.6));
      const g = groups.current[i];
      if (!g) return;
      g.scale.setScalar(s);
      g.position.copy(p.middle).multiplyScalar(1 - s);
    });
  });
  return (
    <group scale={SCALE}>
      <group position={CENTRE.clone().negate()}>
        {parts.map((p, i) => (
          <group key={p.key} ref={(g) => { groups.current[i] = g; }}>
            <mesh geometry={p.geometry} matrixAutoUpdate={false} matrix={p.matrix} renderOrder={p.chamber === 0 ? 0 : 1}>
              <meshPhysicalMaterial
                key={String(glass)} ref={(m) => { skins.current[i] = m; }} color={p.colour} roughness={0.55} clearcoat={0.25} clearcoatRoughness={0.5}
                transparent={glass && p.chamber !== 0} opacity={glass && p.chamber !== 0 ? 0.24 : 1} depthWrite={!glass || p.chamber === 0}
              />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

function Loop() {
  const ecg = useStore((s) => s.ecg);
  const dot = useRef<THREE.Mesh>(null);
  const arrow = useRef<THREE.Mesh>(null);
  const points = useMemo(() => {
    if (!ecg?.loop) return null;
    const size = Math.max(0.3, ...ecg.loop.map((p) => Math.hypot(...p)));
    return ecg.loop.map(([x, y, z]) => new THREE.Vector3(x, -y, -z).multiplyScalar(2.2 / size));
  }, [ecg]);
  useFrame(() => {
    if (!points || !dot.current || !arrow.current || !ecg) return;
    const now = clock.t * FS;
    const beat = ecg.rhythm.beats.find((b) => now >= b - BEFORE && now < b - BEFORE + points.length);
    const p = points[beat === undefined ? 0 : Math.floor(now - beat + BEFORE)];
    dot.current.position.copy(p);
    arrow.current.position.copy(p).multiplyScalar(0.5);
    arrow.current.scale.set(1, Math.max(0.001, p.length()), 1);
    if (p.length() > 0.001) arrow.current.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
  });
  if (!points) return null;
  return (
    <group>
      <Line points={points} color="#0a0a0a" lineWidth={3} />
      <mesh ref={dot}><sphereGeometry args={[0.08, 24, 16]} /><meshBasicMaterial color="#0a0a0a" /></mesh>
      <mesh ref={arrow}><cylinderGeometry args={[0.018, 0.018, 1, 12]} /><meshBasicMaterial color="#0a0a0a" /></mesh>
    </group>
  );
}

function LeadPins({ overlay }: { overlay: RefObject<HTMLDivElement | null> }) {
  const evidence = useStore((s) => s.evidence), target = useStore((s) => s.target), focus = useStore((s) => s.focusLead);
  const set = useStore((s) => s.set);
  const drops = LEADS.map((_, i) => Math.max(0, evidence?.leads[target * 12 + i] ?? 0));
  const most = Math.max(0.02, ...drops);
  return (
    <div className="pins" ref={overlay}>
      {LEADS.map((lead, i) => (
        <button
          key={lead} className="lead-pin" data-on={focus === i} style={{ "--share": drops[i] / most } as CSSProperties}
          aria-label={`Lead ${lead}. Hiding it lowers the ${inText(CLASSES[target])} score by ${drops[i].toFixed(2)}`}
          onClick={() => set({ focusLead: focus === i ? null : i })}
        >{lead}</button>
      ))}
    </div>
  );
}

/** Step back on narrow screens so the side leads stay in view. */
function Fit({ distance }: { distance: number }) {
  const camera = useThree((s) => s.camera), aspect = useThree((s) => s.size.width / s.size.height);
  const wide = aspect >= 1.1;
  useEffect(() => {
    if (!(aspect > 0 && Number.isFinite(aspect))) return; // the window has no size on its first frame
    camera.position.setLength(wide ? distance : distance * Math.min(2, 1.1 / aspect));
  }, [camera, wide, aspect, distance]);
  return null;
}

export function HeartScene({ loop = false, leads = false, glass = false, paused = false, controls = true, beats }: {
  loop?: boolean; leads?: boolean; glass?: boolean; paused?: boolean; controls?: boolean; beats?: number[];
}) {
  const [lost, setLost] = useState(false), overlay = useRef<HTMLDivElement>(null);
  if (lost) return <p className="empty">The 3D view stopped because the graphics card is busy. Reload the page to bring it back.</p>;
  return (
    <>
    <Canvas
      frameloop={paused ? "never" : "always"} dpr={[1, 1.75]} camera={{ position: [1.1, 0.7, controls ? 8 : 7.2], fov: 38 }} gl={{ alpha: true, antialias: true }}
      onCreated={({ gl }) => gl.domElement.addEventListener("webglcontextlost", () => setLost(true))}
      fallback={<p className="empty">This browser cannot draw 3D. The other views still work.</p>}
    >
      {leads && <Fit distance={8} />}
      <ambientLight intensity={0.25} />
      <directionalLight position={[4, 6, 6]} intensity={1.8} />
      <Suspense fallback={null}>
        <Heart glass={glass} own={beats} />
        <Environment resolution={128}>
          <Lightformer intensity={2.2} position={[0, 5, 3]} scale={[8, 4, 1]} color="#ffffff" />
          <Lightformer intensity={1.2} position={[-6, 0, 2]} scale={[3, 8, 1]} color="#ffffff" />
          <Lightformer intensity={1} position={[6, -2, 2]} scale={[3, 8, 1]} color="#ffffff" />
        </Environment>
      </Suspense>
      {loop && <Loop />}
      {leads && <Anchors overlay={overlay} points={LEAD_POINTS} />}
      {controls && <OrbitControls enablePan={false} enableZoom={false} />}
    </Canvas>
    {leads && <LeadPins overlay={overlay} />}
    </>
  );
}

useGLTF.preload(MODEL, false, true);
