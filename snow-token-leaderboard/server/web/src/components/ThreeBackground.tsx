import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { StylePreset } from '../hooks/useUiPreferences';

interface ThreeBackgroundProps {
  preset: StylePreset;
  theme: ResolvedTheme;
  onUnsupported?: () => void;
}

function createGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.28, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.28)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export default function ThreeBackground({ preset, theme, onUnsupported }: ThreeBackgroundProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'default'
      });
    } catch {
      onUnsupported?.();
      return;
    }

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      textures.push(t);
      return t;
    };

    const isDark = theme === 'dark';
    const blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending;
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const handleContextLost = (event: Event) => {
      event.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    const camera = new THREE.PerspectiveCamera(54, width / Math.max(height, 1), 0.1, 120);
    camera.position.set(0, 0, 14.5);

    const glowTexture = trackTex(createGlowTexture());

    let updateScene: (time: number, dt: number) => void = () => {};

    if (preset === 'snow') {
      // Dual-layer 3D snowfall + tumbling ice crystals + aurora gradient ribbon
      const makeSnowLayer = (count: number, size: number, opacity: number, speedMul: number, zRange: number) => {
        const pos = new Float32Array(count * 3);
        const speeds = new Float32Array(count);
        const phases = new Float32Array(count);
        for (let i = 0; i < count; i += 1) {
          pos[i * 3] = (Math.random() - 0.5) * 32;
          pos[i * 3 + 1] = (Math.random() - 0.5) * 20;
          pos[i * 3 + 2] = (Math.random() - 0.5) * zRange;
          speeds[i] = (0.85 + Math.random() * 1.25) * speedMul;
          phases[i] = Math.random() * Math.PI * 2;
        }
        const geo = trackGeo(new THREE.BufferGeometry());
        const attr = new THREE.BufferAttribute(pos, 3);
        geo.setAttribute('position', attr);
        const mat = trackMat(
          new THREE.PointsMaterial({
            color: isDark ? 0xe0f2fe : 0x0284c7,
            size,
            map: glowTexture,
            transparent: true,
            opacity,
            blending,
            depthWrite: false
          })
        );
        worldGroup.add(new THREE.Points(geo, mat));
        return { count, pos, speeds, phases, attr };
      };

      const midSnow = makeSnowLayer(300, 0.28, isDark ? 0.85 : 0.65, 1.0, 12);
      const nearSnow = makeSnowLayer(120, 0.56, isDark ? 0.72 : 0.48, 1.35, 6);

      const crystalGeo = trackGeo(new THREE.OctahedronGeometry(0.72, 0));
      const crystalMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x38bdf8 : 0x0ea5e9,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.48 : 0.36
        })
      );
      const crystals: Array<{ mesh: THREE.Mesh; rx: number; ry: number; baseY: number; phase: number }> = [];
      const crystalCoords = [
        [-10.5, 4.4, -2.0],
        [10.8, 4.6, -2.5],
        [-11.2, -3.2, -3.2],
        [11.0, -3.6, -2.8],
        [-6.5, 5.8, -5.0],
        [6.8, -5.2, -4.8],
        [-8.2, 0.6, -5.8],
        [8.5, 0.4, -5.6],
        [0.0, 6.2, -6.5],
        [0.5, -6.0, -6.2]
      ];
      crystalCoords.forEach(([cx, cy, cz], idx) => {
        const mesh = new THREE.Mesh(crystalGeo, crystalMat);
        mesh.position.set(cx, cy, cz);
        const s = 0.68 + (idx % 3) * 0.34;
        mesh.scale.set(s, s * 1.32, s);
        worldGroup.add(mesh);
        crystals.push({
          mesh,
          rx: 0.24 + idx * 0.03,
          ry: 0.36 + idx * 0.025,
          baseY: cy,
          phase: idx * 0.9
        });
      });

      const ribbonGeo = trackGeo(new THREE.PlaneGeometry(32, 12, 40, 14));
      const ribbonAttr = ribbonGeo.attributes.position as THREE.BufferAttribute;
      const ribbonColors = new Float32Array(ribbonAttr.count * 3);
      const cA = new THREE.Color(isDark ? 0x38bdf8 : 0x0ea5e9);
      const cB = new THREE.Color(isDark ? 0x34d399 : 0x10b981);
      const ribbonBaseY = new Float32Array(ribbonAttr.count);
      for (let i = 0; i < ribbonAttr.count; i += 1) {
        ribbonBaseY[i] = ribbonAttr.getY(i);
        const t = (ribbonAttr.getX(i) + 16) / 32;
        const mixed = cA.clone().lerp(cB, t);
        ribbonColors[i * 3] = mixed.r;
        ribbonColors[i * 3 + 1] = mixed.g;
        ribbonColors[i * 3 + 2] = mixed.b;
      }
      ribbonGeo.setAttribute('color', new THREE.BufferAttribute(ribbonColors, 3));
      const ribbonMat = trackMat(
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.28 : 0.22
        })
      );
      const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbon.position.set(0, 2.4, -6.5);
      ribbon.rotation.x = -0.82;
      worldGroup.add(ribbon);

      updateScene = (time, dt) => {
        for (const layer of [midSnow, nearSnow]) {
          for (let i = 0; i < layer.count; i += 1) {
            const ix = i * 3;
            layer.pos[ix + 1] -= layer.speeds[i] * dt * 1.25;
            layer.pos[ix] += Math.sin(time * 0.95 + layer.phases[i]) * dt * 0.48 + dt * 0.22;
            if (layer.pos[ix + 1] < -10.5) {
              layer.pos[ix + 1] = 10.5;
              layer.pos[ix] = (Math.random() - 0.5) * 32;
            }
            if (layer.pos[ix] > 16.5) layer.pos[ix] = -16.5;
            if (layer.pos[ix] < -16.5) layer.pos[ix] = 16.5;
          }
          layer.attr.needsUpdate = true;
        }

        for (const item of crystals) {
          item.mesh.rotation.x += dt * item.rx;
          item.mesh.rotation.y += dt * item.ry;
          item.mesh.position.y = item.baseY + Math.sin(time * 0.85 + item.phase) * 0.55;
        }

        for (let i = 0; i < ribbonAttr.count; i += 1) {
          const x = ribbonAttr.getX(i);
          const y = ribbonBaseY[i];
          ribbonAttr.setZ(i, Math.sin(x * 0.3 + time * 1.05) * 1.05 + Math.cos(y * 0.42 + time * 0.75) * 0.65);
        }
        ribbonAttr.needsUpdate = true;
      };
    } else if (preset === 'cyber') {
      // Dynamic per-vertex colored synthwave terrain + 3 pulsing rings + warp sparks + flank beacons
      const terrainGeo = trackGeo(new THREE.PlaneGeometry(36, 22, 44, 28));
      const terrainAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
      const terrainColorArr = new Float32Array(terrainAttr.count * 3);
      const terrainColorAttr = new THREE.BufferAttribute(terrainColorArr, 3);
      terrainGeo.setAttribute('color', terrainColorAttr);

      const terrainMat = trackMat(
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.44 : 0.28
        })
      );
      const terrain = new THREE.Mesh(terrainGeo, terrainMat);
      terrain.position.set(0, -3.6, -3.5);
      terrain.rotation.x = -1.08;
      worldGroup.add(terrain);

      const cLow = new THREE.Color(isDark ? 0x22c55e : 0x059669);
      const cHigh = new THREE.Color(isDark ? 0x22d3ee : 0x0284c7);
      const tempColor = new THREE.Color();

      const ringConfigs = [
        { r: 4.5, tube: 0.032, color: isDark ? 0x22c55e : 0x10b981, opacity: isDark ? 0.46 : 0.32, rx: 0.96, ry: 0.2, speed: 0.32 },
        { r: 6.1, tube: 0.026, color: isDark ? 0x22d3ee : 0x06b6d4, opacity: isDark ? 0.38 : 0.26, rx: 1.15, ry: -0.35, speed: -0.24 },
        { r: 7.7, tube: 0.022, color: isDark ? 0x38bdf8 : 0x3b82f6, opacity: isDark ? 0.28 : 0.2, rx: 0.78, ry: 0.45, speed: 0.18 }
      ];
      const rings = ringConfigs.map((cfg) => {
        const g = trackGeo(new THREE.TorusGeometry(cfg.r, cfg.tube, 8, 56));
        const m = trackMat(
          new THREE.MeshBasicMaterial({
            color: cfg.color,
            transparent: true,
            opacity: cfg.opacity,
            blending
          })
        );
        const mesh = new THREE.Mesh(g, m);
        mesh.position.set(0, 1.4, -5.5);
        mesh.rotation.set(cfg.rx, cfg.ry, 0);
        worldGroup.add(mesh);
        return { mesh, speed: cfg.speed };
      });

      const beaconGeo = trackGeo(new THREE.OctahedronGeometry(1.15, 0));
      const beaconMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x22d3ee : 0x0891b2,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.42 : 0.3
        })
      );
      const beaconL = new THREE.Mesh(beaconGeo, beaconMat);
      beaconL.position.set(-10.2, 3.8, -3.5);
      const beaconR = new THREE.Mesh(beaconGeo, beaconMat);
      beaconR.position.set(10.2, 3.8, -3.5);
      worldGroup.add(beaconL, beaconR);

      const sparkCount = 220;
      const sparkPos = new Float32Array(sparkCount * 3);
      const sparkSpeeds = new Float32Array(sparkCount);
      for (let i = 0; i < sparkCount; i += 1) {
        sparkPos[i * 3] = (Math.random() - 0.5) * 30;
        sparkPos[i * 3 + 1] = (Math.random() - 0.5) * 18;
        sparkPos[i * 3 + 2] = (Math.random() - 0.5) * 11 - 1;
        sparkSpeeds[i] = 0.85 + Math.random() * 1.35;
      }
      const sparkGeo = trackGeo(new THREE.BufferGeometry());
      const sparkAttr = new THREE.BufferAttribute(sparkPos, 3);
      sparkGeo.setAttribute('position', sparkAttr);
      const sparkMat = trackMat(
        new THREE.PointsMaterial({
          color: isDark ? 0x34d399 : 0x059669,
          size: isDark ? 0.36 : 0.28,
          map: glowTexture,
          transparent: true,
          opacity: isDark ? 0.88 : 0.65,
          blending,
          depthWrite: false
        })
      );
      worldGroup.add(new THREE.Points(sparkGeo, sparkMat));

      updateScene = (time, dt) => {
        for (let i = 0; i < terrainAttr.count; i += 1) {
          const x = terrainAttr.getX(i);
          const y = terrainAttr.getY(i);
          const wave = Math.sin(x * 0.34 + time * 1.4) * 0.95 + Math.cos(y * 0.42 - time * 1.1) * 0.72;
          terrainAttr.setZ(i, wave);
          const norm = Math.min(1, Math.max(0, (wave + 1.67) / 3.34));
          tempColor.copy(cLow).lerp(cHigh, norm);
          terrainColorArr[i * 3] = tempColor.r;
          terrainColorArr[i * 3 + 1] = tempColor.g;
          terrainColorArr[i * 3 + 2] = tempColor.b;
        }
        terrainAttr.needsUpdate = true;
        terrainColorAttr.needsUpdate = true;

        rings.forEach((r, idx) => {
          r.mesh.rotation.z += dt * r.speed;
          r.mesh.rotation.y += dt * (idx % 2 === 0 ? 0.08 : -0.06);
          const pulse = 1 + Math.sin(time * 1.5 + idx * 1.2) * 0.045;
          r.mesh.scale.set(pulse, pulse, pulse);
        });

        beaconL.rotation.x += dt * 0.45;
        beaconL.rotation.y += dt * 0.6;
        beaconR.rotation.x -= dt * 0.4;
        beaconR.rotation.y += dt * 0.55;

        for (let i = 0; i < sparkCount; i += 1) {
          const ix = i * 3;
          sparkPos[ix + 1] += sparkSpeeds[i] * dt;
          if (sparkPos[ix + 1] > 9.5) {
            sparkPos[ix + 1] = -9.5;
            sparkPos[ix] = (Math.random() - 0.5) * 30;
          }
        }
        sparkAttr.needsUpdate = true;
      };
    } else if (preset === 'terminal') {
      // Traveling radial pulse grid + dual-color matrix stream + nested geodesic cores
      const gridGeo = trackGeo(new THREE.PlaneGeometry(34, 22, 34, 22));
      const gridAttr = gridGeo.attributes.position as THREE.BufferAttribute;
      const gridMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x10b981 : 0x059669,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.34 : 0.22
        })
      );
      const gridMesh = new THREE.Mesh(gridGeo, gridMat);
      gridMesh.position.set(0, -2.8, -3.5);
      gridMesh.rotation.x = -0.96;
      worldGroup.add(gridMesh);

      const outerGeo = trackGeo(new THREE.IcosahedronGeometry(1.85, 0));
      const outerMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x10b981 : 0x059669,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.44 : 0.32
        })
      );
      const innerGeo = trackGeo(new THREE.OctahedronGeometry(0.95, 0));
      const innerMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0xf59e0b : 0xd97706,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.52 : 0.38
        })
      );

      const coreRightOuter = new THREE.Mesh(outerGeo, outerMat);
      coreRightOuter.position.set(9.4, 3.6, -4.0);
      const coreRightInner = new THREE.Mesh(innerGeo, innerMat);
      coreRightInner.position.set(9.4, 3.6, -4.0);

      const coreLeftOuter = new THREE.Mesh(outerGeo, outerMat);
      coreLeftOuter.position.set(-9.6, 3.2, -4.5);
      coreLeftOuter.scale.setScalar(0.8);
      const coreLeftInner = new THREE.Mesh(innerGeo, innerMat);
      coreLeftInner.position.set(-9.6, 3.2, -4.5);
      coreLeftInner.scale.setScalar(0.8);

      worldGroup.add(coreRightOuter, coreRightInner, coreLeftOuter, coreLeftInner);

      const bitCount = 260;
      const bitPos = new Float32Array(bitCount * 3);
      const bitColors = new Float32Array(bitCount * 3);
      const bitSpeeds = new Float32Array(bitCount);
      const green = new THREE.Color(isDark ? 0x10b981 : 0x059669);
      const amber = new THREE.Color(isDark ? 0xf59e0b : 0xd97706);

      for (let i = 0; i < bitCount; i += 1) {
        bitPos[i * 3] = (Math.random() - 0.5) * 30;
        bitPos[i * 3 + 1] = (Math.random() - 0.5) * 19;
        bitPos[i * 3 + 2] = (Math.random() - 0.5) * 10 - 1;
        bitSpeeds[i] = 1.25 + Math.random() * 1.9;
        const c = i % 5 === 0 ? amber : green;
        bitColors[i * 3] = c.r;
        bitColors[i * 3 + 1] = c.g;
        bitColors[i * 3 + 2] = c.b;
      }
      const bitGeo = trackGeo(new THREE.BufferGeometry());
      const bitAttr = new THREE.BufferAttribute(bitPos, 3);
      bitGeo.setAttribute('position', bitAttr);
      bitGeo.setAttribute('color', new THREE.BufferAttribute(bitColors, 3));
      const bitMat = trackMat(
        new THREE.PointsMaterial({
          vertexColors: true,
          size: 0.26,
          map: glowTexture,
          transparent: true,
          opacity: isDark ? 0.88 : 0.65,
          blending,
          depthWrite: false
        })
      );
      worldGroup.add(new THREE.Points(bitGeo, bitMat));

      updateScene = (time, dt) => {
        for (let i = 0; i < gridAttr.count; i += 1) {
          const x = gridAttr.getX(i);
          const y = gridAttr.getY(i);
          const dist = Math.sqrt(x * x + y * y);
          const pulse = Math.sin(dist * 0.55 - time * 2.2) * 0.55;
          gridAttr.setZ(i, pulse);
        }
        gridAttr.needsUpdate = true;

        coreRightOuter.rotation.x += dt * 0.3;
        coreRightOuter.rotation.y += dt * 0.45;
        coreRightInner.rotation.x -= dt * 0.55;
        coreRightInner.rotation.y -= dt * 0.4;

        coreLeftOuter.rotation.x -= dt * 0.25;
        coreLeftOuter.rotation.y += dt * 0.35;
        coreLeftInner.rotation.x += dt * 0.45;
        coreLeftInner.rotation.y -= dt * 0.5;

        for (let i = 0; i < bitCount; i += 1) {
          const ix = i * 3;
          bitPos[ix + 1] += bitSpeeds[i] * dt;
          if (bitPos[ix + 1] > 9.5) {
            bitPos[ix + 1] = -9.5;
            bitPos[ix] = (Math.random() - 0.5) * 30;
          }
        }
        bitAttr.needsUpdate = true;
      };
    } else {
      // linear preset: vivid 3D constellation network + dual counter-precessing orbital rings + flanking polyhedra
      const nodeCount = 180;
      const nodePos = new Float32Array(nodeCount * 3);
      const nodeBase = new Float32Array(nodeCount * 3);
      const nodeColors = new Float32Array(nodeCount * 3);
      const nodePhase = new Float32Array(nodeCount);
      const emerald = new THREE.Color(isDark ? 0x34d399 : 0x10b981);
      const blue = new THREE.Color(isDark ? 0x60a5fa : 0x3b82f6);

      for (let i = 0; i < nodeCount; i += 1) {
        const bx = (Math.random() - 0.5) * 28;
        const by = (Math.random() - 0.5) * 16;
        const bz = (Math.random() - 0.5) * 8 - 1.5;
        nodeBase[i * 3] = bx;
        nodeBase[i * 3 + 1] = by;
        nodeBase[i * 3 + 2] = bz;
        nodePos[i * 3] = bx;
        nodePos[i * 3 + 1] = by;
        nodePos[i * 3 + 2] = bz;
        nodePhase[i] = Math.random() * Math.PI * 2;
        const c = i % 3 === 0 ? blue : emerald;
        nodeColors[i * 3] = c.r;
        nodeColors[i * 3 + 1] = c.g;
        nodeColors[i * 3 + 2] = c.b;
      }

      const nodesGeo = trackGeo(new THREE.BufferGeometry());
      const nodesAttr = new THREE.BufferAttribute(nodePos, 3);
      nodesGeo.setAttribute('position', nodesAttr);
      nodesGeo.setAttribute('color', new THREE.BufferAttribute(nodeColors, 3));
      const nodesMat = trackMat(
        new THREE.PointsMaterial({
          vertexColors: true,
          size: isDark ? 0.42 : 0.34,
          map: glowTexture,
          transparent: true,
          opacity: isDark ? 0.92 : 0.78,
          blending,
          depthWrite: false
        })
      );
      worldGroup.add(new THREE.Points(nodesGeo, nodesMat));

      const maxSegments = 420;
      const linePositions = new Float32Array(maxSegments * 6);
      const lineGeo = trackGeo(new THREE.BufferGeometry());
      const lineAttr = new THREE.BufferAttribute(linePositions, 3);
      lineGeo.setAttribute('position', lineAttr);
      lineGeo.setDrawRange(0, 0);
      const lineMat = trackMat(
        new THREE.LineBasicMaterial({
          color: isDark ? 0x60a5fa : 0x3b82f6,
          transparent: true,
          opacity: isDark ? 0.42 : 0.28,
          blending
        })
      );
      worldGroup.add(new THREE.LineSegments(lineGeo, lineMat));

      const orbitGeo1 = trackGeo(new THREE.TorusGeometry(5.8, 0.024, 8, 64));
      const orbitGeo2 = trackGeo(new THREE.TorusGeometry(7.6, 0.018, 8, 64));
      const orbitMat1 = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x34d399 : 0x10b981,
          transparent: true,
          opacity: isDark ? 0.34 : 0.24
        })
      );
      const orbitMat2 = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x60a5fa : 0x3b82f6,
          transparent: true,
          opacity: isDark ? 0.26 : 0.18
        })
      );
      const orbit1 = new THREE.Mesh(orbitGeo1, orbitMat1);
      orbit1.position.set(0, 0.4, -5);
      orbit1.rotation.set(1.05, 0.25, 0);
      const orbit2 = new THREE.Mesh(orbitGeo2, orbitMat2);
      orbit2.position.set(0, 0.4, -5);
      orbit2.rotation.set(0.85, -0.35, 0.3);
      worldGroup.add(orbit1, orbit2);

      const polyGeo = trackGeo(new THREE.DodecahedronGeometry(1.1, 0));
      const polyMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: isDark ? 0x34d399 : 0x10b981,
          wireframe: true,
          transparent: true,
          opacity: isDark ? 0.34 : 0.24
        })
      );
      const polyL = new THREE.Mesh(polyGeo, polyMat);
      polyL.position.set(-10.2, 3.4, -3.8);
      const polyR = new THREE.Mesh(polyGeo, polyMat);
      polyR.position.set(10.2, -3.2, -3.8);
      worldGroup.add(polyL, polyR);

      const thresholdSq = 3.55 * 3.55;

      updateScene = (time, dt) => {
        for (let i = 0; i < nodeCount; i += 1) {
          const ix = i * 3;
          const p = nodePhase[i];
          nodePos[ix] = nodeBase[ix] + Math.sin(time * 0.72 + p) * 0.78;
          nodePos[ix + 1] = nodeBase[ix + 1] + Math.cos(time * 0.62 + p) * 0.68;
          nodePos[ix + 2] = nodeBase[ix + 2] + Math.sin(time * 0.5 + p * 1.3) * 0.45;
        }
        nodesAttr.needsUpdate = true;

        let segCount = 0;
        for (let i = 0; i < nodeCount && segCount < maxSegments; i += 1) {
          const ix = i * 3;
          const ax = nodePos[ix];
          const ay = nodePos[ix + 1];
          const az = nodePos[ix + 2];
          for (let j = i + 1; j < nodeCount && segCount < maxSegments; j += 1) {
            const jx = j * 3;
            const dx = ax - nodePos[jx];
            const dy = ay - nodePos[jx + 1];
            const dz = az - nodePos[jx + 2];
            if (dx * dx + dy * dy + dz * dz < thresholdSq) {
              const offset = segCount * 6;
              linePositions[offset] = ax;
              linePositions[offset + 1] = ay;
              linePositions[offset + 2] = az;
              linePositions[offset + 3] = nodePos[jx];
              linePositions[offset + 4] = nodePos[jx + 1];
              linePositions[offset + 5] = nodePos[jx + 2];
              segCount += 1;
            }
          }
        }
        lineGeo.setDrawRange(0, segCount * 2);
        lineAttr.needsUpdate = true;

        orbit1.rotation.z += dt * 0.24;
        orbit1.rotation.y += dt * 0.09;
        orbit2.rotation.z -= dt * 0.18;
        orbit2.rotation.x += dt * 0.06;

        polyL.rotation.x += dt * 0.28;
        polyL.rotation.y += dt * 0.36;
        polyR.rotation.x -= dt * 0.26;
        polyR.rotation.y += dt * 0.32;
      };
    }

    let targetMouseX = 0;
    let targetMouseY = 0;
    let smoothMouseX = 0;
    let smoothMouseY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      targetMouseX = (event.clientX / vw - 0.5) * 2;
      targetMouseY = (event.clientY / vh - 0.5) * 2;
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    if (reduceMotion) {
      updateScene(0.8, 0.016);
      renderer.render(scene, camera);
    } else {
      const animate = (now: number) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;
        if (!document.hidden) {
          elapsed += dt;
          updateScene(elapsed, dt);
          smoothMouseX += (targetMouseX - smoothMouseX) * 0.06;
          smoothMouseY += (targetMouseY - smoothMouseY) * 0.06;
          camera.position.x = smoothMouseX * 1.45;
          camera.position.y = -smoothMouseY * 0.95;
          worldGroup.rotation.y = smoothMouseX * 0.08;
          worldGroup.rotation.x = smoothMouseY * 0.05;
          camera.lookAt(0, 0, -2);
          renderer.render(scene, camera);
        }
        rafId = window.requestAnimationFrame(animate);
      };
      rafId = window.requestAnimationFrame(animate);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [preset, theme, onUnsupported]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />;
}
