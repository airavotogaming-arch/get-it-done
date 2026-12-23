import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { ChevronDown, ChevronUp, Sun } from "lucide-react";
import { footprintPolygon, type Building, type Result, type RoofPanelFit } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";

type CameraPreset = "iso" | "top" | "close";

interface BuildingThreeViewProps {
  building: Building;
  result: Result;
  panelFit: RoofPanelFit | null;
}

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "");
    return /swiftshader|llvmpipe|software/i.test(renderer);
  } catch {
    return false;
  }
}

function createFacadeTexture(type: Building["type"], floors: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const base = type === "commercial" ? "#26313d" : type === "society" ? "#3b3e42" : "#443d35";
  const band = type === "commercial" ? "#1e2731" : type === "society" ? "#2f3236" : "#38312b";
  const glass = type === "commercial" ? "#4f7fa3" : type === "society" ? "#5d7488" : "#6e8291";

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);

  const rows = Math.max(2, Math.min(12, floors));
  const rowH = 512 / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    // Floor slab band
    ctx.fillStyle = band;
    ctx.fillRect(0, y, 512, Math.max(4, rowH * 0.16));

    // Windows
    const cols = type === "commercial" ? 12 : 8;
    const colW = 512 / cols;
    const winH = rowH * (type === "commercial" ? 0.56 : 0.44);
    const winY = y + rowH * 0.28;
    for (let c = 0; c < cols; c++) {
      const wx = c * colW + colW * 0.14;
      const ww = colW * 0.72;
      const grad = ctx.createLinearGradient(wx, winY, wx, winY + winH);
      const lit = (r * 7 + c * 13) % 5 === 0;
      grad.addColorStop(0, lit ? "#7ba3bf" : glass);
      grad.addColorStop(1, lit ? "#384c5e" : "#222f3c");
      ctx.fillStyle = grad;
      ctx.fillRect(wx, winY, ww, winH);
      ctx.strokeStyle = "rgba(255,255,255,0.1)";
      ctx.lineWidth = 1;
      ctx.strokeRect(wx, winY, ww, winH);
    }
  }

  // Subtle vertical concrete/mullion grain
  ctx.fillStyle = "rgba(255,255,255,0.025)";
  for (let x = 0; x < 512; x += 64) {
    ctx.fillRect(x, 0, 2, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createRoofDeckTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.fillStyle = "#565a57";
  ctx.fillRect(0, 0, 512, 512);

  // Subtle concrete tile joints
  ctx.strokeStyle = "rgba(20,24,22,0.22)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Weathering speckles
  for (let i = 0; i < 650; i++) {
    const x = (i * 97) % 512;
    const y = (i * 193 + 31) % 512;
    const v = 72 + ((i * 29) % 34);
    ctx.fillStyle = `rgba(${v},${v + 2},${v},0.22)`;
    ctx.fillRect(x, y, 4 + (i % 5), 4 + (i % 4));
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function createSolarCellTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  // Deep monocrystalline navy-blue silicon
  const grad = ctx.createLinearGradient(0, 0, 256, 128);
  grad.addColorStop(0, "#10284d");
  grad.addColorStop(0.5, "#173c6f");
  grad.addColorStop(1, "#0d203d");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  // Cell grid
  ctx.strokeStyle = "rgba(185,215,245,0.42)";
  ctx.lineWidth = 1.5;
  for (let c = 1; c < 10; c++) {
    const x = (256 / 10) * c;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }
  for (let r = 1; r < 6; r++) {
    const y = (128 / 6) * r;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  // Silver busbars
  ctx.strokeStyle = "rgba(220,235,255,0.22)";
  ctx.lineWidth = 1;
  for (let r = 0; r < 6; r++) {
    const y = (128 / 6) * (r + 0.5);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGroundTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.fillStyle = "#141816";
  ctx.fillRect(0, 0, 512, 512);

  // Subtle urban grid
  ctx.strokeStyle = "rgba(212,245,106,0.06)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

function formatHour(hour: number): string {
  const h = Math.floor(hour);
  const m = Math.round((hour - h) * 60);
  const hh = String(m === 60 ? h + 1 : h).padStart(2, "0");
  const mm = String(m === 60 ? 0 : m).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function BuildingThreeView({ building, result, panelFit }: BuildingThreeViewProps) {
  const { t } = useSolar();
  const [mounted, setMounted] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [sunHour, setSunHour] = useState(11.5);
  const [preset, setPreset] = useState<CameraPreset>("iso");
  const [controlsOpen, setControlsOpen] = useState(true);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const updateSunRef = useRef<((hour: number) => void) | null>(null);
  const setPresetRef = useRef<((p: CameraPreset) => void) | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const outline = useMemo(() => footprintPolygon(building), [building]);
  const floors = Math.max(
    1,
    building.levels ?? (building.type === "commercial" ? 4 : building.type === "society" ? 7 : 2),
  );
  const heightM = Math.max(4.5, Math.min(48, floors * 3.2));

  useEffect(() => {
    if (!mounted) return;
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const softwareGl = detectSoftwareGl(renderer.getContext());
    if (softwareGl) {
      renderer.setPixelRatio(1);
    } else {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = softwareGl ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(260, container.clientHeight);
    renderer.setSize(width, height);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const skyColor = new THREE.Color("#0e1318");
    scene.background = skyColor;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;

    const mLat = 111320;
    const mLng = 111320 * Math.cos((building.lat * Math.PI) / 180);
    const localPts: Array<[number, number]> = outline.map(([lat, lng]) => [
      (lng - building.lng) * mLng, // East = +X
      -(lat - building.lat) * mLat, // North = -Z
    ]);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of localPts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const spanX = Math.max(6, maxX - minX);
    const spanZ = Math.max(6, maxZ - minZ);
    const radius = Math.max(spanX, spanZ) * 0.6;
    const maxDim = Math.max(radius * 2, heightM);
    // Linear fog starts well behind the building so the roof & panels stay 100% crisp at any scale
    scene.fog = new THREE.Fog(skyColor, maxDim * 2.2, maxDim * 6.5);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.5, Math.max(600, maxDim * 12));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !softwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = Math.max(6, radius * 0.25);
    controls.maxDistance = Math.max(120, maxDim * 3.5);

    const targetCenter = new THREE.Vector3(0, heightM * 0.55, 0);
    const presetPos = (p: CameraPreset): { pos: THREE.Vector3; tgt: THREE.Vector3 } => {
      if (p === "top") {
        return {
          pos: new THREE.Vector3(0.01, heightM + radius * 2.15, radius * 0.14),
          tgt: new THREE.Vector3(0, heightM, 0),
        };
      }
      if (p === "close") {
        return {
          pos: new THREE.Vector3(
            radius * 0.65,
            heightM + Math.max(6, radius * 0.42),
            radius * 0.68,
          ),
          tgt: new THREE.Vector3(0, heightM + 0.8, 0),
        };
      }
      return {
        pos: new THREE.Vector3(radius * 1.15, heightM + radius * 0.88, radius * 1.25),
        tgt: targetCenter.clone(),
      };
    };

    const initialCam = presetPos("iso");
    camera.position.copy(initialCam.pos);
    controls.target.copy(initialCam.tgt);
    controls.update();

    // Lighting
    const hemiLight = new THREE.HemisphereLight("#c9dcf2", "#262b26", 0.9);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight("#fff3dc", 2.35);
    sunLight.castShadow = true;
    const shadowSize = softwareGl ? 1024 : 2048;
    sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    const shadowExtent = Math.max(24, maxDim * 1.4);
    sunLight.shadow.camera.left = -shadowExtent;
    sunLight.shadow.camera.right = shadowExtent;
    sunLight.shadow.camera.top = shadowExtent;
    sunLight.shadow.camera.bottom = -shadowExtent;
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = shadowExtent * 5;
    sunLight.shadow.bias = -0.0006;
    scene.add(sunLight);

    // Fill rim light
    const rimLight = new THREE.DirectionalLight("#95b8d9", 0.45);
    rimLight.position.set(-shadowExtent, heightM * 1.4, -shadowExtent);
    scene.add(rimLight);

    // Disposables registry
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const groundTex = createGroundTexture();
    groundTex.anisotropy = maxAniso;
    textures.push(groundTex);

    const facadeTex = createFacadeTexture(building.type, floors);
    facadeTex.anisotropy = maxAniso;
    textures.push(facadeTex);

    const roofTex = createRoofDeckTexture();
    roofTex.anisotropy = maxAniso;
    textures.push(roofTex);

    const cellTex = createSolarCellTexture();
    cellTex.anisotropy = maxAniso;
    textures.push(cellTex);

    // Extended urban ground plane
    const groundGeo = new THREE.CircleGeometry(Math.max(220, maxDim * 8), 48);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.94,
      metalness: 0.04,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);
    geometries.push(groundGeo);
    materials.push(groundMat);

    // Building group
    const group = new THREE.Group();
    scene.add(group);

    // Extrude footprint shape (THREE.Shape uses x, y where rotateX(-PI/2) maps +y -> -z)
    const shape = new THREE.Shape();
    localPts.forEach(([x, z], idx) => {
      const sy = -z;
      if (idx === 0) shape.moveTo(x, sy);
      else shape.lineTo(x, sy);
    });
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: heightM,
      bevelEnabled: false,
    });
    bodyGeo.rotateX(-Math.PI / 2);

    const wallMat = new THREE.MeshStandardMaterial({
      map: facadeTex,
      roughness: building.type === "commercial" ? 0.38 : 0.72,
      metalness: building.type === "commercial" ? 0.32 : 0.08,
    });
    const bodyRoofMat = new THREE.MeshStandardMaterial({
      map: roofTex,
      roughness: 0.88,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, [bodyRoofMat, wallMat]);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    group.add(bodyMesh);
    geometries.push(bodyGeo);
    materials.push(wallMat, bodyRoofMat);

    // Roof parapet segments + bold electric-lime rim caps around perimeter
    const parapetH =
      building.type === "residential" ? 0.65 : Math.max(1.15, Math.min(2.4, radius * 0.025));
    const parapetW = Math.max(0.32, Math.min(1.1, radius * 0.012));
    const parapetMat = new THREE.MeshStandardMaterial({
      color: "#6b706d",
      roughness: 0.82,
      metalness: 0.05,
    });
    const limeCapMat = new THREE.MeshBasicMaterial({ color: "#d4f56a" });
    materials.push(parapetMat, limeCapMat);

    for (let i = 0; i < localPts.length; i++) {
      const [x1, z1] = localPts[i]!;
      const [x2, z2] = localPts[(i + 1) % localPts.length]!;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const yaw = -Math.atan2(dz, dx);
      const segGeo = new THREE.BoxGeometry(len, parapetH, parapetW);
      const seg = new THREE.Mesh(segGeo, parapetMat);
      seg.position.set((x1 + x2) / 2, heightM + parapetH / 2, (z1 + z2) / 2);
      seg.rotation.y = yaw;
      seg.castShadow = true;
      seg.receiveShadow = true;
      group.add(seg);
      geometries.push(segGeo);

      const capGeo = new THREE.BoxGeometry(
        len + parapetW * 0.6,
        Math.max(0.18, parapetW * 0.45),
        parapetW * 1.18,
      );
      const cap = new THREE.Mesh(capGeo, limeCapMat);
      cap.position.set((x1 + x2) / 2, heightM + parapetH + 0.1, (z1 + z2) / 2);
      cap.rotation.y = yaw;
      group.add(cap);
      geometries.push(capGeo);
    }

    // Rooftop details: lift room / staircase + overhead water tank + HVAC units
    const detailScale = Math.max(0.85, Math.min(3.8, radius / 16));
    const liftMat = new THREE.MeshStandardMaterial({
      color: "#4d5250",
      roughness: 0.78,
      metalness: 0.08,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: "#7e8583",
      roughness: 0.42,
      metalness: 0.58,
    });
    const tankMat = new THREE.MeshStandardMaterial({
      color: "#d4dad7",
      roughness: 0.52,
      metalness: 0.06,
    });
    materials.push(liftMat, metalMat, tankMat);

    const isInsidePoly = (px: number, pz: number): boolean => {
      let inside = false;
      for (let i = 0, j = localPts.length - 1; i < localPts.length; j = i++) {
        const [xi, zi] = localPts[i]!;
        const [xj, zj] = localPts[j]!;
        const intersect =
          zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
        if (intersect) inside = !inside;
      }
      return inside;
    };

    const pickInteriorPoint = (candidates: Array<[number, number]>): [number, number] => {
      for (const pt of candidates) {
        if (isInsidePoly(pt[0], pt[1])) return pt;
      }
      return [0, 0];
    };

    const [utilityX, utilityZ] = pickInteriorPoint([
      [minX + (maxX - minX) * 0.28, minZ + (maxZ - minZ) * 0.28],
      [minX + (maxX - minX) * 0.35, minZ + (maxZ - minZ) * 0.35],
      [0, 0],
    ]);
    // Lift / stairwell bulkhead
    const liftW = Math.min(3.4 * detailScale, spanX * 0.24);
    const liftD = Math.min(3.0 * detailScale, spanZ * 0.24);
    const liftH = building.type === "residential" ? 2.2 : 2.9;
    const liftGeo = new THREE.BoxGeometry(liftW, liftH, liftD);
    const liftMesh = new THREE.Mesh(liftGeo, liftMat);
    liftMesh.position.set(utilityX, heightM + liftH / 2, utilityZ);
    liftMesh.castShadow = true;
    liftMesh.receiveShadow = true;
    group.add(liftMesh);
    geometries.push(liftGeo);

    // Water tank on plinth
    const tankR = Math.min(0.95 * detailScale, spanX * 0.1);
    const tankH = 1.65;
    const tankGeo = new THREE.CylinderGeometry(tankR, tankR, tankH, 16);
    const tankMesh = new THREE.Mesh(tankGeo, tankMat);
    tankMesh.position.set(utilityX, heightM + liftH + tankH / 2, utilityZ);
    tankMesh.castShadow = true;
    group.add(tankMesh);
    geometries.push(tankGeo);

    // HVAC chillers on commercial & society roofs (kept strictly inside footprint near utility core)
    if (building.type !== "residential" && spanX > 12 && spanZ > 10) {
      const unitGeo = new THREE.BoxGeometry(1.8 * detailScale, 1.05, 1.15 * detailScale);
      const fanGeo = new THREE.CylinderGeometry(0.42 * detailScale, 0.42 * detailScale, 0.12, 16);
      geometries.push(unitGeo, fanGeo);
      const stepX = Math.max(liftW * 0.9, 2.5 * detailScale);
      for (let i = 0; i < 2; i++) {
        const ux = utilityX + stepX;
        const uz = utilityZ + (i - 0.5) * 1.9 * detailScale;
        if (!isInsidePoly(ux, uz)) continue;
        const unit = new THREE.Mesh(unitGeo, metalMat);
        unit.position.set(ux, heightM + 0.525, uz);
        unit.castShadow = true;
        unit.receiveShadow = true;
        group.add(unit);

        const fan = new THREE.Mesh(fanGeo, liftMat);
        fan.position.set(ux, heightM + 1.1, uz);
        group.add(fan);
      }
    }

    // Instanced solar panels matching fitPanelsOnRoof polygons
    const panelPolys = panelFit?.panels ?? [];
    if (panelPolys.length > 0) {
      const count = panelPolys.length;
      const panelThickness = Math.max(0.08, Math.min(0.24, radius * 0.002));
      const mountLift = Math.max(0.45, Math.min(0.95, radius * 0.008));
      const cellGeo = new THREE.BoxGeometry(1, panelThickness, 1);
      const frameGeo = new THREE.BoxGeometry(1.08, panelThickness * 0.9, 1.08);
      const legGeo = new THREE.BoxGeometry(0.12, mountLift, 0.12);
      geometries.push(cellGeo, frameGeo, legGeo);

      const cellMat = new THREE.MeshStandardMaterial({
        map: cellTex,
        color: "#8ebff7",
        emissive: "#0a2042",
        emissiveIntensity: 0.35,
        roughness: 0.18,
        metalness: 0.42,
      });
      const frameMat = new THREE.MeshStandardMaterial({
        color: "#b7c0c7",
        roughness: 0.35,
        metalness: 0.78,
      });
      const legMat = new THREE.MeshStandardMaterial({
        color: "#6d747a",
        roughness: 0.48,
        metalness: 0.7,
      });
      materials.push(cellMat, frameMat, legMat);

      const cellInst = new THREE.InstancedMesh(cellGeo, cellMat, count);
      const frameInst = new THREE.InstancedMesh(frameGeo, frameMat, count);
      const legInst = new THREE.InstancedMesh(legGeo, legMat, count * 2);
      cellInst.castShadow = true;
      cellInst.receiveShadow = true;
      frameInst.castShadow = true;
      frameInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      const tiltRad = THREE.MathUtils.degToRad(16); // Thane latitude ~19° optimal tilt

      for (let i = 0; i < count; i++) {
        const poly = panelPolys[i]!;
        const pts = poly.map(([lat, lng]) => [
          (lng - building.lng) * mLng,
          -(lat - building.lat) * mLat,
        ]);
        const cx = pts.reduce((s, p) => s + p[0]!, 0) / pts.length;
        const cz = pts.reduce((s, p) => s + p[1]!, 0) / pts.length;
        const [p0x, p0z] = pts[0]!;
        const [p1x, p1z] = pts[1]!;
        const [p2x, p2z] = pts[2]!;
        const edgeLenA = Math.max(0.7, Math.hypot(p1x! - p0x!, p1z! - p0z!));
        const edgeLenB = Math.max(0.7, Math.hypot(p2x! - p1x!, p2z! - p1z!));
        const yaw = -Math.atan2(p1z! - p0z!, p1x! - p0x!);

        dummy.position.set(cx, heightM + mountLift + 0.03, cz);
        dummy.rotation.set(tiltRad, yaw, 0, "YXZ");
        dummy.scale.set(edgeLenA, 1, edgeLenB);
        dummy.updateMatrix();
        cellInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(cx, heightM + mountLift, cz);
        dummy.scale.set(edgeLenA, 1, edgeLenB);
        dummy.updateMatrix();
        frameInst.setMatrixAt(i, dummy.matrix);

        // Two steel mounting legs per panel flush with roof deck
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const off = edgeLenA * 0.3;
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);

        dummy.position.set(cx - cosY * off, heightM + 0.21, cz + sinY * off);
        dummy.updateMatrix();
        legInst.setMatrixAt(i * 2, dummy.matrix);

        dummy.position.set(cx + cosY * off, heightM + 0.21, cz - sinY * off);
        dummy.updateMatrix();
        legInst.setMatrixAt(i * 2 + 1, dummy.matrix);
      }

      cellInst.instanceMatrix.needsUpdate = true;
      frameInst.instanceMatrix.needsUpdate = true;
      legInst.instanceMatrix.needsUpdate = true;
      cellInst.computeBoundingSphere();
      frameInst.computeBoundingSphere();
      legInst.computeBoundingSphere();

      group.add(legInst, frameInst, cellInst);
    }

    // Coalesced on-demand renderer + camera preset damping
    let rafId = 0;
    let disposed = false;
    let animTargetPos: THREE.Vector3 | null = null;
    let animTargetLook: THREE.Vector3 | null = null;

    const renderNow = () => {
      if (disposed) return;
      rafId = 0;

      if (animTargetPos && animTargetLook) {
        const dt = 0.016;
        const speed = softwareGl ? 18 : 8.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, animTargetPos.x, speed, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, animTargetPos.y, speed, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, animTargetPos.z, speed, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, animTargetLook.x, speed, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, animTargetLook.y, speed, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, animTargetLook.z, speed, dt);
        controls.update();

        const settled =
          camera.position.distanceTo(animTargetPos) < 0.15 &&
          controls.target.distanceTo(animTargetLook) < 0.1;
        if (settled) {
          camera.position.copy(animTargetPos);
          controls.target.copy(animTargetLook);
          controls.update();
          animTargetPos = null;
          animTargetLook = null;
        } else {
          requestRender();
        }
      }

      renderer.render(scene, camera);
    };

    const requestRender = () => {
      if (disposed || rafId) return;
      rafId = window.requestAnimationFrame(renderNow);
    };

    const updateSun = (hour: number) => {
      // Thane solar arc: sunrise ~6:30, solar noon ~12:30, sunset ~18:15
      const frac = THREE.MathUtils.clamp((hour - 6.5) / 11.5, 0, 1);
      const azim = THREE.MathUtils.lerp(Math.PI * 0.45, Math.PI * 1.55, frac); // East -> South -> West
      const elev =
        Math.sin(frac * Math.PI) * THREE.MathUtils.degToRad(68) + THREE.MathUtils.degToRad(10);
      const dist = Math.max(40, maxDim * 2.2);

      sunLight.position.set(
        Math.sin(azim) * Math.cos(elev) * dist,
        Math.sin(elev) * dist,
        Math.cos(azim) * Math.cos(elev) * dist,
      );

      // Warm sunrise/sunset tint vs crisp midday white
      const middayFactor = Math.sin(frac * Math.PI);
      const color = new THREE.Color().setHSL(
        THREE.MathUtils.lerp(0.08, 0.12, middayFactor),
        THREE.MathUtils.lerp(0.55, 0.14, middayFactor),
        THREE.MathUtils.lerp(0.72, 0.96, middayFactor),
      );
      sunLight.color.copy(color);
      sunLight.intensity = THREE.MathUtils.lerp(1.4, 2.55, middayFactor);
      hemiLight.intensity = THREE.MathUtils.lerp(0.55, 1.0, middayFactor);

      const bg = new THREE.Color().setHSL(
        0.58,
        THREE.MathUtils.lerp(0.28, 0.2, middayFactor),
        THREE.MathUtils.lerp(0.045, 0.08, middayFactor),
      );
      scene.background = bg;
      if (scene.fog instanceof THREE.Fog) scene.fog.color.copy(bg);
      requestRender();
    };

    updateSunRef.current = updateSun;
    setPresetRef.current = (p: CameraPreset) => {
      const next = presetPos(p);
      animTargetPos = next.pos;
      animTargetLook = next.tgt;
      requestRender();
    };

    updateSun(sunHour);

    controls.addEventListener("start", () => {
      animTargetPos = null;
      animTargetLook = null;
    });
    controls.addEventListener("change", requestRender);

    const ro = new ResizeObserver(() => {
      if (disposed) return;
      const w = Math.max(240, container.clientWidth);
      const h = Math.max(220, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    requestRender();

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((tx) => tx.dispose());
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      updateSunRef.current = null;
      setPresetRef.current = null;
    };
    // Rebuild only when building geometry or fitted panels change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mounted,
    building.id,
    building.type,
    building.lat,
    building.lng,
    floors,
    heightM,
    outline,
    panelFit?.panels.length,
  ]);

  useEffect(() => {
    updateSunRef.current?.(sunHour);
  }, [sunHour]);

  const selectPreset = (p: CameraPreset) => {
    setPreset(p);
    setPresetRef.current?.(p);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0c0d0c]">
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold text-white">{t.threeTitle}</h2>
          <p className="truncate text-[11px] text-neutral-400 tabular-nums">
            {building.name} · {panelFit?.fittedCount ?? result.panels} {t.panels} ·{" "}
            {result.systemKw.toFixed(1)} kW
          </p>
        </div>
        <button
          type="button"
          onClick={() => setControlsOpen((v) => !v)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-[#141614] px-2.5 text-[11px] font-medium text-neutral-200 transition-colors hover:border-[#d4f56a]/45 hover:text-[#d4f56a]"
        >
          <span>{controlsOpen ? t.threeHideControls : t.threeShowControls}</span>
          {controlsOpen ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </button>
      </div>

      <div className="relative h-[380px] w-full bg-[#101417] sm:h-[440px]">
        {!mounted || webglFailed ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-neutral-400">
            {webglFailed ? t.threeWebglFallback : ""}
          </div>
        ) : (
          <div
            ref={containerRef}
            className="h-full w-full cursor-grab active:cursor-grabbing"
            aria-label={t.threeTitle}
          />
        )}

        {/* Collapsible solid matte bottom control dock (zero backdrop-blur over WebGL) */}
        {mounted && !webglFailed && controlsOpen && (
          <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.12] bg-[#0c0d0c]/95 px-3.5 py-2.5">
            <label className="flex min-w-[190px] flex-1 items-center gap-2.5 text-[11px] text-neutral-300">
              <Sun className="size-3.5 shrink-0 text-[#d4f56a]" />
              <span className="shrink-0 font-medium">{t.threeSunTime}</span>
              <input
                type="range"
                min={6.5}
                max={18}
                step={0.25}
                value={sunHour}
                onChange={(e) => setSunHour(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer accent-[#d4f56a]"
              />
              <span className="w-10 shrink-0 text-right font-semibold text-[#d4f56a] tabular-nums">
                {formatHour(sunHour)}
              </span>
            </label>

            <div className="flex items-center gap-1">
              {(
                [
                  { id: "iso", label: t.threeViewIso },
                  { id: "top", label: t.threeViewTop },
                  { id: "close", label: t.threeViewClose },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectPreset(item.id)}
                  className={cn(
                    "h-7 rounded-full px-2.5 text-[11px] font-semibold transition-colors",
                    preset === item.id
                      ? "bg-[#d4f56a] text-[#0c0d0c]"
                      : "bg-[#191c19] text-neutral-300 hover:bg-[#232723] hover:text-white",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
