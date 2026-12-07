import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";
import * as THREE from "three";

const MAX_CHANNELS = 32;

const vertexShader = /* glsl */ `
  uniform vec3 uPositions[${MAX_CHANNELS}];
  uniform float uValues[${MAX_CHANNELS}];
  uniform int uCount;
  uniform float uGain;
  uniform float uPulseAmp;
  uniform float uTime;

  varying vec3 vNormalDir;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying float vCurvature;

  attribute float aCurvature;

  void main() {
    vLocalPos = position;
    vCurvature = aCurvature;

    float weightedSum = 0.0;
    float weightTotal = 0.0;
    for (int i = 0; i < ${MAX_CHANNELS}; i++) {
      if (i >= uCount) break;
      float d = distance(position, uPositions[i]);
      float w = exp(-15.0 * d * d);
      weightedSum += w * uValues[i];
      weightTotal += w;
    }
    float intensity = (weightTotal > 0.0001) ? (weightedSum / weightTotal) : 0.0;
    float normalized = clamp(intensity / uGain, 0.0, 1.0);

    float seizureFactor = smoothstep(0.45, 1.0, normalized);
    float wave = 0.75 + 0.25 * sin(uTime * 14.0);
    vec3 displacedPos = position + normal * (seizureFactor * uPulseAmp * wave);

    vec4 worldPosition = modelMatrix * vec4(displacedPos, 1.0);
    vWorldPos = worldPosition.xyz;
    vNormalDir = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uPositions[${MAX_CHANNELS}];
  uniform float uValues[${MAX_CHANNELS}];
  uniform int uCount;
  uniform float uGain;
  uniform float uOpacity;
  uniform float uClipX;
  uniform float uClipDir;

  varying vec3 vNormalDir;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying float vCurvature;

  vec3 activeHeatmapColor(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.10, 0.72, 0.85);
    vec3 c1 = vec3(0.98, 0.82, 0.14);
    vec3 c2 = vec3(0.98, 0.38, 0.06);
    vec3 c3 = vec3(0.92, 0.06, 0.06);

    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
    return mix(c2, c3, (t - 0.66) / 0.34);
  }

  void main() {
    if (vLocalPos.x * uClipDir > uClipX) discard;

    if (!gl_FrontFacing) {
      vec3 interiorColor = vec3(0.24, 0.13, 0.15) * (0.7 + 0.3 * vCurvature);
      gl_FragColor = vec4(interiorColor, uOpacity);
      return;
    }

    float weightedSum = 0.0;
    float weightTotal = 0.0;

    for (int i = 0; i < ${MAX_CHANNELS}; i++) {
      if (i >= uCount) break;
      float d = distance(vLocalPos, uPositions[i]);
      float w = exp(-15.0 * d * d);
      weightedSum += w * uValues[i];
      weightTotal += w;
    }

    float intensity = (weightTotal > 0.0001) ? (weightedSum / weightTotal) : 0.0;
    float normalized = clamp(intensity / uGain, 0.0, 1.0);

    vec3 sulcusTissue = vec3(0.42, 0.24, 0.25);
    vec3 gyrusTissue  = vec3(0.89, 0.76, 0.73);
    float foldFactor = smoothstep(0.15, 0.92, vCurvature);
    vec3 naturalBrainColor = mix(sulcusTissue, gyrusTissue, foldFactor);

    float heatMix = smoothstep(0.14, 0.78, normalized);
    vec3 thermalColor = activeHeatmapColor((normalized - 0.14) / 0.86);
    vec3 surfaceAlbedo = mix(naturalBrainColor, thermalColor, heatMix * 0.88);

    float sulciAO = mix(0.45, 1.12, foldFactor);

    vec3 N = normalize(vNormalDir);
    vec3 L1 = normalize(vec3(2.4, 4.2, 3.0));
    vec3 L2 = normalize(vec3(-2.8, -1.8, -2.2));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 H = normalize(L1 + V);

    float wrapDiff = max((dot(N, L1) + 0.35) / 1.35, 0.0) * 0.68;
    float fillDiff = max(dot(N, L2), 0.0) * 0.22;
    float ambient = 0.24;
    float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.28 * foldFactor;
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);

    vec3 finalColor = surfaceAlbedo * sulciAO * (ambient + wrapDiff + fillDiff) + vec3(spec) + surfaceAlbedo * fresnel * 0.22;
    float finalAlpha = clamp(uOpacity + fresnel * (1.0 - uOpacity) * 0.65, 0.18, 1.0);
    gl_FragColor = vec4(finalColor, finalAlpha);
  }
`;

function ElectrodeNode({
  elec,
  label,
  isSelected,
  isHovered,
  onSelect,
  onHover,
  onUnhover,
  clipX,
  clipDir = 1,
}) {
  const labelDivRef = useRef();
  const { camera } = useThree();
  const tmpVec = useMemo(() => new THREE.Vector3(), []);

  const contactPos = useMemo(
    () => elec.position.clone().addScaledVector(elec.normal, 0.006),
    [elec]
  );

  useFrame(() => {
    if (!labelDivRef.current) return;
    if (isSelected || isHovered) {
      labelDivRef.current.style.opacity = "1";
      return;
    }
    tmpVec.copy(camera.position).sub(elec.position).normalize();
    const facing = elec.normal.dot(tmpVec);
    labelDivRef.current.style.opacity = facing > -0.12 ? "1" : "0.12";
  });

  if (elec.position.x * clipDir > clipX) return null;

  return (
    <group position={contactPos} quaternion={elec.quaternion}>
      {/* Matte Black EEG Electrode Patch Disc */}
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover();
        }}
        onPointerOut={onUnhover}
      >
        <cylinderGeometry
          args={[isSelected ? 0.03 : 0.02, isSelected ? 0.03 : 0.02, 0.01, 20]}
        />
        <meshStandardMaterial
          color={isSelected ? "#facc15" : isHovered ? "#38bdf8" : "#090d16"}
          metalness={0.35}
          roughness={0.4}
          emissive={isSelected ? "#f59e0b" : isHovered ? "#0284c7" : "#000000"}
          emissiveIntensity={isSelected ? 0.8 : 0.4}
        />
      </mesh>

      {/* Black Electrode Connector Pin */}
      <mesh position={[0, 0.012, 0]}>
        <cylinderGeometry args={[0.0045, 0.0045, 0.016, 10]} />
        <meshStandardMaterial
          color={isSelected ? "#fde047" : "#090d16"}
          metalness={0.4}
          roughness={0.35}
        />
      </mesh>

      {/* 10-20 Channel Label */}
      <Html position={[0, 0.026, 0]} center style={{ pointerEvents: "none" }}>
        <div
          ref={labelDivRef}
          style={{
            background: isSelected
              ? "rgba(250, 204, 21, 0.96)"
              : "rgba(15, 23, 42, 0.84)",
            color: isSelected ? "#0f172a" : "#f1f5f9",
            padding: isSelected || isHovered ? "2px 6px" : "1px 4px",
            borderRadius: "4px",
            fontSize: isSelected || isHovered ? "11px" : "9px",
            fontWeight: 700,
            fontFamily: "monospace",
            border: isSelected
              ? "1px solid #ffffff"
              : "1px solid rgba(148, 163, 184, 0.4)",
            whiteSpace: "nowrap",
            boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
            transition: "opacity 0.15s ease",
          }}
        >
          {label}
        </div>
      </Html>
    </group>
  );
}

export default function BrainHeatmap({
  positions,
  channels,
  liveRmsRef,
  selectedChannel,
  onSelectChannel,
  gain = 110.0,
  opacity = 1.0,
  clipX = 1.1,
  clipDir = 1,
  pulseAmp = 0.028,
  paused = false,
  cameraPreset,
}) {
  const matRef = useRef();
  const brainMeshRef = useRef();
  const controlsRef = useRef();
  const pulseTimeRef = useRef(0);
  const { camera } = useThree();
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [meshData, setMeshData] = useState(null);

  useEffect(() => {
    if (!cameraPreset || !controlsRef.current) return;
    const views = {
      superior: [0, 3.1, 0.01],
      anterior: [0, 0.2, 3.0],
      left: [-3.0, 0.25, 0],
      right: [3.0, 0.25, 0],
    };
    const targetPos = views[cameraPreset.view];
    if (targetPos) {
      camera.position.set(...targetPos);
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.update();
    }
  }, [cameraPreset, camera]);

  useEffect(() => {
    fetch("/brain_mesh.json")
      .then((res) => res.json())
      .then((data) => setMeshData(data));
  }, []);

  const { brainGeometry, attachedElectrodes } = useMemo(() => {
    if (!meshData) return { brainGeometry: null, attachedElectrodes: [] };

    const geo = new THREE.BufferGeometry();
    const posArr = new Float32Array(meshData.positions);
    geo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
    geo.setIndex(meshData.indices);
    geo.computeVertexNormals();

    const normAttr = geo.attributes.normal;
    const vertCount = posArr.length / 3;
    const indices = meshData.indices;

    const neighbors = Array.from({ length: vertCount }, () => []);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      neighbors[a].push(b, c);
      neighbors[b].push(a, c);
      neighbors[c].push(a, b);
    }

    const curvature = new Float32Array(vertCount);
    for (let i = 0; i < vertCount; i++) {
      const vx = posArr[i * 3];
      const vy = posArr[i * 3 + 1];
      const vz = posArr[i * 3 + 2];
      const nx = normAttr.getX(i);
      const ny = normAttr.getY(i);
      const nz = normAttr.getZ(i);

      const nbrs = neighbors[i];
      if (nbrs.length === 0) {
        curvature[i] = 0.5;
        continue;
      }

      let lapDotN = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const j = nbrs[k];
        const dx = posArr[j * 3] - vx;
        const dy = posArr[j * 3 + 1] - vy;
        const dz = posArr[j * 3 + 2] - vz;
        lapDotN += -(dx * nx + dy * ny + dz * nz);
      }
      lapDotN /= nbrs.length;
      curvature[i] = THREE.MathUtils.clamp(0.5 + lapDotN * 38.0, 0.0, 1.0);
    }

    geo.setAttribute("aCurvature", new THREE.BufferAttribute(curvature, 1));

    const snapped = positions.map((rawPos) => {
      const target = new THREE.Vector3(...rawPos);
      let bestDistSq = Infinity;
      let bestPos = target.clone();
      let bestNorm = target.clone().normalize();

      for (let i = 0; i < vertCount; i++) {
        const dx = posArr[i * 3] - target.x;
        const dy = posArr[i * 3 + 1] - target.y;
        const dz = posArr[i * 3 + 2] - target.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestPos.set(posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2]);
          bestNorm.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i)).normalize();
        }
      }

      const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        bestNorm
      );

      return { position: bestPos, normal: bestNorm, quaternion: quat };
    });

    return { brainGeometry: geo, attachedElectrodes: snapped };
  }, [meshData, positions]);

  const uniforms = useMemo(() => {
    const posArray = Array.from({ length: MAX_CHANNELS }, (_, i) =>
      attachedElectrodes[i]
        ? attachedElectrodes[i].position.clone()
        : new THREE.Vector3(0, 1, 0)
    );
    const valArray = new Float32Array(MAX_CHANNELS);
    return {
      uPositions: { value: posArray },
      uValues: { value: valArray },
      uCount: { value: attachedElectrodes.length },
      uGain: { value: gain },
      uOpacity: { value: opacity },
      uClipX: { value: clipX },
      uClipDir: { value: clipDir },
      uPulseAmp: { value: pulseAmp },
      uTime: { value: 0 },
    };
  }, [attachedElectrodes]);

  useFrame((_, delta) => {
    if (!matRef.current) return;
    const latest = liveRmsRef.current;
    if (latest && latest.length > 0) {
      for (let i = 0; i < Math.min(latest.length, MAX_CHANNELS); i++) {
        matRef.current.uniforms.uValues.value[i] = latest[i];
      }
    }
    if (!paused) {
      pulseTimeRef.current += delta;
    }
    matRef.current.uniforms.uGain.value = gain;
    matRef.current.uniforms.uOpacity.value = opacity;
    matRef.current.uniforms.uClipX.value = clipX;
    matRef.current.uniforms.uClipDir.value = clipDir;
    matRef.current.uniforms.uPulseAmp.value = pulseAmp;
    matRef.current.uniforms.uTime.value = pulseTimeRef.current;
  });

  if (!brainGeometry) return null;

  return (
    <group>
      <mesh ref={brainMeshRef} geometry={brainGeometry}>
        <shaderMaterial
          ref={matRef}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          uniforms={uniforms}
          side={THREE.DoubleSide}
          transparent={opacity < 0.99}
          depthWrite={opacity >= 0.99}
        />
      </mesh>

      {attachedElectrodes.map((elec, idx) => (
        <ElectrodeNode
          key={channels[idx]}
          elec={elec}
          label={channels[idx]}
          isSelected={idx === selectedChannel}
          isHovered={idx === hoveredIdx}
          onSelect={() => onSelectChannel(idx)}
          onHover={() => setHoveredIdx(idx)}
          onUnhover={() => setHoveredIdx(null)}
          clipX={clipX}
          clipDir={clipDir}
        />
      ))}

      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.08}
        minDistance={1.5}
        maxDistance={4.8}
      />
    </group>
  );
}
