"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { clock, DURATION } from "@/lib/clock";
import { useStore } from "@/lib/store";

const T = 157, ROWS = 72, W = 6.4, D = 3.8, H = 1.3;

/** The most time-varying channels of the last convolution layer, ordered by when they peak. */
function build(features: Float32Array) {
  const channels = Array.from({ length: 512 }, (_, c) => {
    const x = features.subarray(c * T, (c + 1) * T);
    let sum = 0, square = 0, peak = 0;
    for (let i = 0; i < T; i++) { sum += x[i]; square += x[i] * x[i]; if (x[i] > x[peak]) peak = i; }
    return { x, peak, spread: square / T - (sum / T) ** 2 };
  }).sort((a, b) => b.spread - a.spread).slice(0, ROWS).sort((a, b) => a.peak - b.peak);
  const geometry = new THREE.PlaneGeometry(W, D, T - 1, ROWS - 1);
  geometry.rotateX(-Math.PI / 2);
  const p = geometry.attributes.position as THREE.BufferAttribute, colour = new Float32Array(p.count * 3);
  const low = new THREE.Color("#f4f4f4"), mid = new THREE.Color("#bcbcbc"), high = new THREE.Color("#e3122a"), c = new THREE.Color();
  channels.forEach(({ x }, r) => {
    let lo = Infinity, hi = -Infinity;
    for (const v of x) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let i = 0; i < T; i++) {
      const v = hi > lo ? (x[i] - lo) / (hi - lo) : 0, k = r * T + i;
      p.setY(k, v * v * H);
      if (v < 0.5) c.lerpColors(low, mid, v * 2); else c.lerpColors(mid, high, v * 2 - 1);
      c.toArray(colour, k * 3);
    }
  });
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function Terrain({ features }: { features: Float32Array }) {
  const geometry = useMemo(() => build(features), [features]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const plane = useRef<THREE.Mesh>(null);
  useFrame(() => { if (plane.current) plane.current.position.x = (clock.t / DURATION - 0.5) * W; });
  return (
    <group position={[0, -0.4, 0]}>
      <mesh geometry={geometry}><meshStandardMaterial vertexColors roughness={0.6} side={THREE.DoubleSide} /></mesh>
      <mesh ref={plane} position={[0, H / 2, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[D, H * 1.15]} /><meshBasicMaterial color="#0a0a0a" transparent opacity={0.12} side={THREE.DoubleSide} depthWrite={false} /></mesh>
    </group>
  );
}

export function Network() {
  const result = useStore((s) => s.result);
  if (!result) return null;
  return (
    <section className="block">
      <div className="wrap head"><h2 className="big">Inside the model</h2><p className="lede">Each ridge is one of the {ROWS} most active detectors in the last convolution layer, running left to right over the 10 seconds. Peaks show when a detector fired.</p></div>
      <div className="wrap"><div className="stage" role="img" aria-label="3D surface of activity in the model's last convolution layer over 10 seconds">
        <Canvas dpr={[1, 1.75]} camera={{ position: [2.4, 3.9, 6], fov: 42 }}>
          <ambientLight intensity={1.4} /><directionalLight position={[-4, 6, 3]} intensity={2.2} />
          <Terrain features={result.features} />
          <OrbitControls enablePan={false} enableZoom={false} />
        </Canvas>
      </div></div>
      <p className="wrap status">The grey plane follows playback. On this device the model took {Math.round(result.ms)} ms.</p>
    </section>
  );
}
