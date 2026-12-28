"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { CLASSES, inText } from "@/lib/ecg";
import { Anchors } from "@/components/Anchors";
import { useStore } from "@/lib/store";
import { ClassPicker } from "@/components/ClassPicker";

interface Atlas { mean: number[]; axes: number[][]; scale: number; explained: number; points: [number, number, number][]; labels: string[] }
const SPREAD = 3.2, NEAR = 40;

function dotTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.beginPath(); g.arc(32, 32, 30, 0, 7); g.fill();
  return new THREE.CanvasTexture(c);
}

function Cloud({ points, colour, size, opacity, texture }: { points: [number, number, number][]; colour: string; size: number; opacity: number; texture: THREE.Texture }) {
  const positions = useMemo(() => new Float32Array(points.flatMap((p) => p.map((v) => v * SPREAD))), [points]);
  if (!points.length) return null;
  return (
    <points key={positions.length}>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[positions, 3]} /></bufferGeometry>
      <pointsMaterial color={colour} size={size} map={texture} alphaTest={0.05} depthWrite={false} transparent opacity={opacity} sizeAttenuation />
    </points>
  );
}

export function CaseMap() {
  const [atlas, setAtlas] = useState<Atlas | null>(null), [failed, setFailed] = useState(false);
  const target = useStore((s) => s.target), result = useStore((s) => s.result);
  const texture = useMemo(() => dotTexture(), []);
  useEffect(() => { fetch("/data/atlas.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setAtlas).catch(() => setFailed(true)); }, []);
  const split = useMemo(() => {
    const yes: [number, number, number][] = [], no: [number, number, number][] = [];
    atlas?.points.forEach((p, i) => (atlas.labels[i][target] === "1" ? yes : no).push(p));
    return { yes, no };
  }, [atlas, target]);
  const centre = useMemo(() => [0, 1, 2].map((k) => {
    const v = (atlas?.points ?? []).map((p) => p[k]);
    return v.length ? ((Math.min(...v) + Math.max(...v)) / 2) * SPREAD : 0;
  }) as [number, number, number], [atlas]);
  const here = useMemo(() => {
    if (!atlas || !result) return null;
    const p = atlas.axes.map((axis) => axis.reduce((s, a, i) => s + a * (result.embedding[i] - atlas.mean[i]), 0) / atlas.scale) as [number, number, number];
    const near = atlas.points.map((q, i) => ({ i, d: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) })).filter((n) => n.d > 0.0015).sort((a, b) => a.d - b.d).slice(0, NEAR);
    return { p, share: near.filter((n) => atlas.labels[n.i][target] === "1").length };
  }, [atlas, result, target]);
  const overlay = useRef<HTMLDivElement>(null);
  const anchor = useMemo(() => (here ? [new THREE.Vector3(...here.p).multiplyScalar(SPREAD).add(new THREE.Vector3(0, 0.3, 0))] : []), [here]);
  if (failed) return <div className="wrap view"><h1>The case map did not load</h1><p className="lede">Check the connection and reload the page.</p></div>;
  const name = inText(CLASSES[target]);
  return (
    <section className="view">
      <div className="wrap head"><h1>{here ? `${here.share} of the ${NEAR} nearest recordings are labelled ${name}` : "Placing this ECG"}</h1><ClassPicker /></div>
      <div className="wrap"><div className="stage" role="img" aria-label={`3D map of 2,158 test recordings with ${name} highlighted`}>
        {atlas && (
          <Canvas dpr={[1, 1.75]} frameloop="demand" camera={{ position: [centre[0] + 3.2, centre[1] + 2.2, centre[2] + 6], fov: 42 }}>
            <Cloud points={split.no} colour="#bdbdbd" size={0.085} opacity={0.6} texture={texture} />
            <Cloud points={split.yes} colour="#0a0a0a" size={0.115} opacity={0.95} texture={texture} />
            {here && <group position={here.p.map((v) => v * SPREAD) as [number, number, number]}>
              <mesh><sphereGeometry args={[0.11, 32, 20]} /><meshBasicMaterial color="#e3122a" /></mesh>
            </group>}
            <Anchors overlay={overlay} points={anchor} />
            <OrbitControls target={centre} enablePan={false} enableZoom={false} autoRotate={false} />
          </Canvas>
        )}
        <div className="pins" ref={overlay}><span className="map-here" hidden={!here}>This ECG</span></div>
      </div></div>
      <div className="wrap split"><p className="legend"><i className="dot black" /> labelled {name} ({split.yes.length}) <i className="dot grey" /> other test recordings ({split.no.length}) <i className="dot red" /> this ECG</p>
      <p className="status">Recordings the model sees as similar sit close together. The three axes keep {atlas ? Math.round(atlas.explained * 100) : 74}% of the variation in the model&apos;s 512-number description.</p></div>
    </section>
  );
}
