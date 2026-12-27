"use client";

import { useFrame } from "@react-three/fiber";
import type { RefObject } from "react";
import * as THREE from "three";

const v = new THREE.Vector3();

/** Moves the children of an overlay to follow points in the 3D scene, nearest on top. */
export function Anchors({ overlay, points }: { overlay: RefObject<HTMLDivElement | null>; points: THREE.Vector3[] }) {
  useFrame(({ camera, size }) => {
    const nodes = overlay.current?.children;
    if (!nodes) return;
    points.forEach((p, i) => {
      const node = nodes[i] as HTMLElement | undefined;
      if (!node) return;
      v.copy(p).project(camera);
      node.style.transform = `translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px) translate(-50%, -50%)`;
      node.style.zIndex = String(Math.round((1 - v.z) * 1000));
      node.style.visibility = v.z < 1 ? "visible" : "hidden";
    });
  });
  return null;
}
