import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { dataUrl } from "./data";
import {
  latLonToScene,
  moonFixedKmToScene,
  MOON_RADIUS_KM,
  SCENE_RADIUS,
  sceneToLatLon,
} from "./coords";
import { createMoonMaterial, moonUniforms } from "./moonMaterial";
import { makeProceduralAlbedo, makeProceduralDisplacement, makeStarfield } from "./procedural";
import {
  INTERIOR_LAYERS,
  MOON_RADIUS_KM as INTERIOR_RADIUS_KM,
  pointAlongPath,
  predictArrivals,
  type RayPath,
} from "./geophysics/interior";
import { bouguerCurtainRgb, curtainMantleFloor, curtainPoint, curtainRadii, mantleCurtainRgb } from "./geophysics/curtain";
import type { TransectSample } from "./geophysics/transect";
import type {
  Ce3Lpr,
  Ce5Lrpr,
  CraftEphem,
  DeepNest,
  KaguyaLrs,
  KaguyaTrack,
  LayerId,
  LunarMission,
  LunarState,
  MoonEvent,
  RadarSection,
  SpacecraftEphem,
  Station,
  TraceFile,
} from "./types";
import {
  isMobileLayout,
  isTouchUi,
  MOBILE_PICK_RADIUS_PX,
  nearestWithinRadius,
  rendererPixelRatio,
} from "./ui/touchPick";
import { fullMoonCameraDistance, orbitMinDistance } from "./ui/cameraFrame";
import { craftSpeedKmS } from "./ui/craftKinematics";
import { cullOverlappingLabels, labelPriority, type LabelBox } from "./ui/labelCull";

export interface ScenePick {
  kind: "station" | "event" | "craft" | "mission" | "surface";
  id: string;
  label: string;
  detail: string;
}

export interface CraftFix {
  key: string;
  name: string;
  altKm: number;
  speedKmS: number | null;
  lat: number;
  lon: number;
}

interface CraftView {
  data: CraftEphem;
  line: THREE.Line;
  marker: THREE.Mesh;
  windowS: number;
}

interface EventBatch {
  mesh: THREE.InstancedMesh;
  ids: string[];
}

const TYPE_COLOR: Record<string, number> = {
  artificial_impact: 0xf0c36a,
  deep_moonquake: 0xe08ad6,
  deep_moonquake_unclassified: 0xc9b7ff,
  shallow_moonquake: 0xff8d6a,
  meteoroid_impact: 0x9ecbff,
};

export function cameraDistanceForAltitude(altKm: number): number {
  return THREE.MathUtils.clamp((MOON_RADIUS_KM + altKm) / MOON_RADIUS_KM, 1.12, 14);
}

export class MoonScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly scene = new THREE.Scene();
  readonly controls: OrbitControls;
  readonly moon: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private stations = new THREE.Group();
  private events = new THREE.Group();
  private nests = new THREE.Group();
  private craftGroup = new THREE.Group();
  private interior = new THREE.Group();
  private rayGroup = new THREE.Group();
  private interiorLabels: Array<{ id: string; at: THREE.Vector3 }> = [];
  private rayPulses: Array<{ mesh: THREE.Mesh; path: RayPath; travelTimeS: number }> = [];
  private raysEnabled = true;
  private selectedEvent: MoonEvent | null = null;
  private selectedTraces: TraceFile[] = [];
  private lunarReplayS = 0;
  private wave: THREE.Object3D | null = null;
  private radarGroup = new THREE.Group();
  private kaguyaGroup = new THREE.Group();
  private ce3Group = new THREE.Group();
  private ce5Group = new THREE.Group();
  private transectGroup = new THREE.Group();
  private transectHover: THREE.Mesh | null = null;
  private transectHoverColumn: THREE.Line | null = null;
  private transectCurtainOn = true;
  private transectSamples: TransectSample[] = [];
  private transectLabelAt: { a: THREE.Vector3; b: THREE.Vector3 } | null = null;
  private transectFitPoints: THREE.Vector3[] = [];
  private transectCurtainMid: THREE.Vector3 | null = null;
  private transectTraverseDir: THREE.Vector3 | null = null;
  private transectMantleFloor = 0.5;
  private missionsGroup = new THREE.Group();
  private catalogMissions: LunarMission[] = [];
  private labelRoot: HTMLElement;
  private labelNodes = new Map<string, HTMLElement>();
  private hoveredLabelId: string | null = null;
  private selectedLabelId: string | null = null;
  private tourLabelIds = new Set<string>();
  private craftViews: CraftView[] = [];
  private eventBatches: EventBatch[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private catalogStations: Station[] = [];
  private catalogEvents: MoonEvent[] = [];
  private clipPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  private cutaway = 0;
  private fly: {
    from: THREE.Vector3;
    to: THREE.Vector3;
    fromTarget: THREE.Vector3;
    target: THREE.Vector3;
    start: number;
    duration: number;
  } | null = null;
  private radarLabelAt: THREE.Vector3 | null = null;
  private radarFenceMid: THREE.Vector3 | null = null;
  private radarTraverseDir: THREE.Vector3 | null = null;
  private radarFitPoints: THREE.Vector3[] = [];
  private kaguyaLabels: Array<{ id: string; at: THREE.Vector3 }> = [];
  private kaguyaFenceMids = new Map<string, { mid: THREE.Vector3; dir: THREE.Vector3 }>();
  private kaguyaFitPoints: THREE.Vector3[] = [];
  private ce3LabelAt: THREE.Vector3 | null = null;
  private ce3FenceMid: THREE.Vector3 | null = null;
  private ce3TraverseDir: THREE.Vector3 | null = null;
  private ce3FitPoints: THREE.Vector3[] = [];
  private ce5LabelAt: THREE.Vector3 | null = null;
  private ce5ColumnMid: THREE.Vector3 | null = null;
  private ce5FitPoints: THREE.Vector3[] = [];
  textureNote = "procedural fallback";
  craftFixes: CraftFix[] = [];

  constructor(canvas: HTMLCanvasElement, labelRoot: HTMLElement) {
    this.labelRoot = labelRoot;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setClearColor(0x03050a, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true;

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 400);
    this.camera.position.set(0, 0.35, 3.15);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = orbitMinDistance(typeof window !== "undefined" && isMobileLayout());
    this.controls.maxDistance = 16;
    this.controls.target.set(0, 0, 0);
    this.applyInputProfile();

    this.scene.add(makeStarfield());
    this.scene.add(
      this.stations,
      this.events,
      this.nests,
      this.craftGroup,
      this.interior,
      this.rayGroup,
      this.radarGroup,
      this.kaguyaGroup,
      this.ce3Group,
      this.ce5Group,
      this.transectGroup,
      this.missionsGroup,
    );
    this.missionsGroup.visible = false;

    const color = makeProceduralAlbedo();
    const disp = makeProceduralDisplacement();
    const overlay = makeProceduralAlbedo(4, 2);
    this.material = createMoonMaterial(color, disp, overlay);
    const geo = new THREE.SphereGeometry(SCENE_RADIUS, 192, 128);
    this.moon = new THREE.Mesh(geo, this.material);
    this.moon.renderOrder = 0;
    this.scene.add(this.moon);

    this.buildInterior();
    this.resize();
  }

  async loadTextures(): Promise<void> {
    const loader = new THREE.TextureLoader();
    const load = (path: string) =>
      new Promise<THREE.Texture | null>((resolve) => {
        loader.load(
          dataUrl(path),
          (tex) => resolve(tex),
          undefined,
          () => resolve(null),
        );
      });

    const color = await load("textures/lroc_color_2k.webp");
    const disp = await load("textures/ldem_4_rg8.webp");
    const uniforms = moonUniforms(this.material);
    if (color) {
      color.colorSpace = THREE.SRGBColorSpace;
      color.anisotropy = 8;
      uniforms.uColor.value = color;
      this.textureNote = "LROC color";
    }
    if (disp) {
      disp.colorSpace = THREE.NoColorSpace;
      disp.minFilter = THREE.LinearFilter;
      disp.magFilter = THREE.LinearFilter;
      disp.generateMipmaps = false;
      uniforms.uDisp.value = disp;
      uniforms.uDispRg8.value = 1;
      this.textureNote = color ? "LROC color + LOLA RG8 relief ×6" : "LOLA RG8 relief ×6";
    }
  }

  setStations(stations: Station[]): void {
    this.catalogStations = stations;
    this.stations.clear();
    for (const station of stations) {
      const pos = latLonToScene(station.lat, station.lon, SCENE_RADIUS * 1.012);
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.012, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0x7ddec8 }),
      );
      marker.position.copy(pos);
      marker.userData = { kind: "station", id: station.id };
      this.stations.add(marker);
      this.ensureLabel(`station-${station.id}`, station.id, "station");
    }
  }

  setMissions(missions: LunarMission[]): void {
    this.catalogMissions = missions;
    this.missionsGroup.clear();
    for (const mission of missions) {
      const future = mission.kind === "upcoming_geophysics";
      const color = future ? 0x7ec8ff : 0xf0c36a;
      const base = latLonToScene(mission.lat, mission.lon, SCENE_RADIUS * 1.01);
      const tip = latLonToScene(mission.lat, mission.lon, SCENE_RADIUS * 1.055);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0024, 0.0024, 0.045, 8),
        new THREE.MeshBasicMaterial({ color }),
      );
      stem.position.copy(base).lerp(tip, 0.5);
      stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.clone().normalize());
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(future ? 0.014 : 0.012, 12, 12),
        new THREE.MeshBasicMaterial({ color }),
      );
      head.position.copy(tip);
      head.userData = { kind: "mission", id: mission.id };
      stem.userData = { kind: "mission", id: mission.id };
      this.missionsGroup.add(stem, head);
      this.ensureLabel(`mission-${mission.id}`, mission.name, "mission");
    }
  }

  setMissionsVisible(visible: boolean): void {
    this.missionsGroup.visible = visible;
  }

  get missionsVisible(): boolean {
    return this.missionsGroup.visible;
  }

  setEvents(events: MoonEvent[]): void {
    this.catalogEvents = events;
    this.events.clear();
    this.eventBatches = [];
    const located = events.filter((e) => e.lat != null && e.lon != null);
    const surface = located.filter((e) => (e.depthKm ?? 0) < 50);
    const deep = located.filter((e) => (e.depthKm ?? 0) >= 50);
    this.addEventBatch(surface, false);
    this.addEventBatch(deep, true);
  }

  private addEventBatch(events: MoonEvent[], deep: boolean): void {
    if (!events.length) return;
    const geo = new THREE.SphereGeometry(deep ? 0.008 : 0.006, 8, 8);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const mesh = new THREE.InstancedMesh(geo, mat, events.length);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const ids: string[] = [];
    events.forEach((event, i) => {
      const depth = event.depthKm ?? 0;
      const radius = SCENE_RADIUS * (1 - depth / MOON_RADIUS_KM);
      const pos = latLonToScene(event.lat!, event.lon!, Math.max(0.28, radius) * (deep ? 1 : 1.012));
      dummy.position.copy(pos);
      const scale = event.recordings.length ? 1.8 : 1;
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      color.setHex(TYPE_COLOR[event.type] ?? 0x9ecbff);
      mesh.setColorAt(i, color);
      ids.push(event.id);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.userData = { kind: "event-batch", deep };
    mesh.visible = !deep || this.cutaway > 0.05;
    this.events.add(mesh);
    this.eventBatches.push({ mesh, ids });
  }

  setNests(nests: DeepNest[]): void {
    this.nests.clear();
    for (const nest of nests) {
      const radius = SCENE_RADIUS * (1 - nest.depthKm / MOON_RADIUS_KM);
      const pos = latLonToScene(nest.lat, nest.lon, Math.max(0.2, radius));
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.012, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xd67ad6 }),
      );
      marker.position.copy(pos);
      marker.userData = { kind: "nest", id: nest.id };
      this.nests.add(marker);
    }
    this.nests.visible = this.cutaway > 0.05;
  }

  async setLayer(layer: LayerId): Promise<void> {
    const uniforms = moonUniforms(this.material);
    if (layer === "optical") {
      uniforms.uOverlayMix.value = 0;
      return;
    }
    const loader = new THREE.TextureLoader();
    const path =
      layer === "bouguer" ? "gravity/grail_bouguer_l600.webp" : "gravity/grail_crust_thickness_m1.webp";
    const tex = await new Promise<THREE.Texture | null>((resolve) => {
      loader.load(dataUrl(path), resolve, undefined, () => resolve(null));
    });
    if (tex) {
      tex.colorSpace = THREE.SRGBColorSpace;
      uniforms.uOverlay.value = tex;
      uniforms.uOverlayMix.value = 0.9;
    }
  }

  setCutaway(amount: number): void {
    this.cutaway = THREE.MathUtils.clamp(amount, 0, 1);
    this.syncClipPlane();
    this.nests.visible = this.cutaway > 0.05;
    for (const batch of this.eventBatches) {
      if (batch.mesh.userData.deep) batch.mesh.visible = this.cutaway > 0.05;
    }
    this.syncRayVisibility();
    this.syncInteriorLegendLabels();
  }

  get cutawayAmount(): number {
    return this.cutaway;
  }

  setRaysEnabled(on: boolean): void {
    this.raysEnabled = on;
    this.syncRayVisibility();
  }

  get rayPathCount(): number {
    return this.rayPulses.length;
  }

  setSelectedSeismic(event: MoonEvent | null, traces: TraceFile[]): void {
    this.selectedEvent = event;
    this.selectedTraces = traces;
    this.rebuildRays();
  }

  setReplayLunarTime(secondsSinceOrigin: number): void {
    this.lunarReplayS = secondsSinceOrigin;
    this.updateRayPulses();
  }

  private syncClipPlane(): void {
    const uniforms = moonUniforms(this.material);
    uniforms.uClipOn.value = this.cutaway > 0.01 ? 1 : 0;
    const camDir = this.camera.position.clone().normalize();
    const threshold = THREE.MathUtils.lerp(1.2, 0.18, this.cutaway);
    this.clipPlane.normal.copy(camDir);
    this.clipPlane.constant = threshold;
    uniforms.uClipNormal.value.copy(camDir);
    uniforms.uClipConst.value = threshold;
    const showInterior = this.cutaway > 0.02;
    this.interior.visible = showInterior;
    const translucent = this.raysEnabled && this.selectedEvent != null && this.cutaway <= 0.02;
    uniforms.uOpacity.value = translucent ? 0.38 : 1;
    this.material.depthWrite = !translucent;
    this.material.transparent = true;
  }

  setSpacecraft(ephem: SpacecraftEphem | null): void {
    this.craftGroup.clear();
    this.craftViews = [];
    if (!ephem) return;
    for (const craft of ephem.craft) {
      const geo = new THREE.BufferGeometry();
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: craft.color, transparent: true, opacity: 0.9 }),
      );
      line.frustumCulled = false;
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(craft.key.startsWith("artemis") ? 0.03 : 0.022, 12, 12),
        new THREE.MeshBasicMaterial({ color: craft.color }),
      );
      marker.userData = { kind: "craft", id: craft.key };
      this.craftGroup.add(line, marker);
      this.craftViews.push({
        data: craft,
        line,
        marker,
        windowS: craft.key.startsWith("artemis") ? 8 * 3600 : 90 * 60,
      });
      this.ensureLabel(`craft-${craft.key}`, craft.name, "craft");
    }
  }

  setSpacecraftVisible(visible: boolean): void {
    this.craftGroup.visible = visible;
  }

  updateSpacecraft(date: Date): void {
    const unix = date.getTime() / 1000;
    const fixes: CraftFix[] = [];
    for (const view of this.craftViews) {
      const sample = interpolateCraft(view.data, unix);
      if (!sample) {
        view.marker.visible = false;
        continue;
      }
      view.marker.visible = true;
      const pos = moonFixedKmToScene(sample.x, sample.y, sample.z);
      view.marker.position.copy(pos);
      const ll = sceneToLatLon(pos);
      const r = Math.hypot(sample.x, sample.y, sample.z);
      fixes.push({
        key: view.data.key,
        name: view.data.name,
        altKm: r - MOON_RADIUS_KM,
        speedKmS: craftSpeedKmS(view.data, unix),
        lat: ll.lat,
        lon: ll.lon,
      });
      const pts: THREE.Vector3[] = [];
      const { data } = view;
      const i0 = Math.max(0, Math.floor((unix - view.windowS - data.tStart) / data.stepS));
      const i1 = Math.min(data.samples.length - 1, Math.ceil((unix + view.windowS - data.tStart) / data.stepS));
      for (let i = i0; i <= i1; i++) {
        const s = data.samples[i];
        pts.push(moonFixedKmToScene(s.x, s.y, s.z));
      }
      view.line.geometry.dispose();
      view.line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    }
    this.craftFixes = fixes;
  }

  async setRadar(section: RadarSection | null, visible: boolean): Promise<void> {
    this.radarGroup.clear();
    this.radarLabelAt = null;
    this.radarFenceMid = null;
    this.radarTraverseDir = null;
    this.radarFitPoints = [];
    const label = this.labelNodes.get("radar-ce4");
    if (label) label.style.display = "none";
    if (!section || !visible || section.track.length < 2) {
      this.radarGroup.visible = false;
      return;
    }
    this.radarGroup.visible = true;
    const step = Math.max(1, Math.floor(section.track.length / 420));
    const rawTrack = section.track.filter((_, i) => i % step === 0 || i === section.track.length - 1);
    const track = exaggerateRadarTrack(rawTrack);
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    // True 208 m depth and 1.74 km traverse are sub-pixel on the globe, so the
    // fence rises outward from the surface with a readable exaggerated footprint.
    const baseR = SCENE_RADIUS * 1.002;
    const fenceHeight = 0.22;
    track.forEach((pt, i) => {
      const base = latLonToScene(pt.lat, pt.lon, baseR);
      const top = latLonToScene(pt.lat, pt.lon, baseR + fenceHeight);
      positions.push(base.x, base.y, base.z, top.x, top.y, top.z);
      const u = i / (track.length - 1);
      uvs.push(u, 1, u, 0);
      if (i < track.length - 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const loader = new THREE.TextureLoader();
    const tex = await new Promise<THREE.Texture | null>((resolve) => {
      loader.load(dataUrl(section.panel), resolve, undefined, () => resolve(null));
    });
    if (tex) tex.colorSpace = THREE.SRGBColorSpace;
    const fence = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0x4fd2ff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    fence.renderOrder = 2;
    this.radarGroup.add(fence);
    if (tex) {
      const radargram = new THREE.Mesh(
        geo.clone(),
        new THREE.MeshBasicMaterial({
          map: tex,
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      radargram.renderOrder = 3;
      this.radarGroup.add(radargram);
    }
    const footprint = track.map((pt) => latLonToScene(pt.lat, pt.lon, SCENE_RADIUS * 1.008));
    const footprintCurve = new THREE.CatmullRomCurve3(footprint);
    this.radarGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(footprintCurve, Math.max(24, footprint.length), 0.007, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xf0c36a }),
      ),
    );
    const rim = track.map((pt) => latLonToScene(pt.lat, pt.lon, baseR + fenceHeight));
    const rimCurve = new THREE.CatmullRomCurve3(rim);
    this.radarGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(rimCurve, Math.max(24, rim.length), 0.005, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xb8f3ff }),
      ),
    );
    const mid = track[Math.floor(track.length / 2)] ?? track[0];
    const start = track[0];
    const end = track[track.length - 1];
    this.radarFenceMid = latLonToScene(mid.lat, mid.lon, baseR + fenceHeight * 0.5);
    this.radarTraverseDir = latLonToScene(end.lat, end.lon, 1).sub(latLonToScene(start.lat, start.lon, 1)).normalize();
    this.radarLabelAt = latLonToScene(mid.lat, mid.lon, baseR + fenceHeight + 0.02);
    this.radarFitPoints = track.flatMap((pt) => [
      latLonToScene(pt.lat, pt.lon, baseR),
      latLonToScene(pt.lat, pt.lon, baseR + fenceHeight),
    ]);
    this.radarFitPoints.push(this.radarLabelAt);
    this.ensureLabel("radar-ce4", "Chang'e-4 LPR · exaggerated fence", "radar");
  }

  async setCe3Radar(section: Ce3Lpr | null, visible: boolean): Promise<void> {
    this.ce3Group.clear();
    this.ce3LabelAt = null;
    this.ce3FenceMid = null;
    this.ce3TraverseDir = null;
    this.ce3FitPoints = [];
    const label = this.labelNodes.get("radar-ce3");
    if (label) label.style.display = "none";
    if (!section || !visible || section.track.length < 2) {
      this.ce3Group.visible = false;
      return;
    }
    this.ce3Group.visible = true;
    const track = exaggerateRadarTrack(section.track);
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const baseR = SCENE_RADIUS * 1.002;
    const fenceHeight = 0.2;
    track.forEach((pt, i) => {
      const base = latLonToScene(pt.lat, pt.lon, baseR);
      const top = latLonToScene(pt.lat, pt.lon, baseR + fenceHeight);
      positions.push(base.x, base.y, base.z, top.x, top.y, top.z);
      const u = i / (track.length - 1);
      uvs.push(u, 1, u, 0);
      if (i < track.length - 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const loader = new THREE.TextureLoader();
    const tex = await new Promise<THREE.Texture | null>((resolve) => {
      loader.load(dataUrl(section.annotated), resolve, undefined, () => resolve(null));
    });
    if (tex) tex.colorSpace = THREE.SRGBColorSpace;
    const fence = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0x7ddec8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
      }),
    );
    fence.renderOrder = 2;
    this.ce3Group.add(fence);
    if (tex) {
      const radargram = new THREE.Mesh(
        geo.clone(),
        new THREE.MeshBasicMaterial({
          map: tex,
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      radargram.renderOrder = 3;
      this.ce3Group.add(radargram);
    }
    const footprint = track.map((pt) => latLonToScene(pt.lat, pt.lon, SCENE_RADIUS * 1.008));
    this.ce3Group.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(footprint), Math.max(24, footprint.length), 0.007, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xf0c36a }),
      ),
    );
    const rim = track.map((pt) => latLonToScene(pt.lat, pt.lon, baseR + fenceHeight));
    this.ce3Group.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim), Math.max(24, rim.length), 0.005, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xb8f3ff }),
      ),
    );
    const mid = track[Math.floor(track.length / 2)] ?? track[0];
    const start = track[0];
    const end = track[track.length - 1];
    this.ce3FenceMid = latLonToScene(mid.lat, mid.lon, baseR + fenceHeight * 0.5);
    this.ce3TraverseDir = latLonToScene(end.lat, end.lon, 1).sub(latLonToScene(start.lat, start.lon, 1)).normalize();
    this.ce3LabelAt = latLonToScene(mid.lat, mid.lon, baseR + fenceHeight + 0.02);
    this.ce3FitPoints = track.flatMap((pt) => [
      latLonToScene(pt.lat, pt.lon, baseR),
      latLonToScene(pt.lat, pt.lon, baseR + fenceHeight),
    ]);
    this.ce3FitPoints.push(this.ce3LabelAt);
    this.ensureLabel("radar-ce3", "Chang'e-3 LPR · Mare Imbrium", "radar");
  }

  async setCe5Radar(section: Ce5Lrpr | null, visible: boolean): Promise<void> {
    this.ce5Group.clear();
    this.ce5LabelAt = null;
    this.ce5ColumnMid = null;
    this.ce5FitPoints = [];
    const label = this.labelNodes.get("radar-ce5");
    if (label) label.style.display = "none";
    if (!section || !visible) {
      this.ce5Group.visible = false;
      return;
    }
    this.ce5Group.visible = true;
    const baseR = SCENE_RADIUS * 1.004;
    const columnHeight = 0.22;
    const halfWidthDeg = 0.55;
    const left = { lat: section.lat, lon: section.lon - halfWidthDeg };
    const right = { lat: section.lat, lon: section.lon + halfWidthDeg };
    const corners = [
      latLonToScene(left.lat, left.lon, baseR),
      latLonToScene(left.lat, left.lon, baseR + columnHeight),
      latLonToScene(right.lat, right.lon, baseR),
      latLonToScene(right.lat, right.lon, baseR + columnHeight),
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [
          corners[0].x, corners[0].y, corners[0].z,
          corners[1].x, corners[1].y, corners[1].z,
          corners[2].x, corners[2].y, corners[2].z,
          corners[3].x, corners[3].y, corners[3].z,
        ],
        3,
      ),
    );
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 1, 1, 0], 2));
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    const loader = new THREE.TextureLoader();
    const tex = await new Promise<THREE.Texture | null>((resolve) => {
      loader.load(dataUrl(section.annotated), resolve, undefined, () => resolve(null));
    });
    if (tex) tex.colorSpace = THREE.SRGBColorSpace;
    const glow = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0xf0c36a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    glow.renderOrder = 2;
    this.ce5Group.add(glow);
    if (tex) {
      const radargram = new THREE.Mesh(
        geo.clone(),
        new THREE.MeshBasicMaterial({
          map: tex,
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.94,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      radargram.renderOrder = 3;
      this.ce5Group.add(radargram);
    }
    const stemBase = latLonToScene(section.lat, section.lon, SCENE_RADIUS * 1.01);
    const stemTip = latLonToScene(section.lat, section.lon, baseR + columnHeight);
    this.ce5Group.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([stemBase, stemTip]), 8, 0.006, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xffe2a8 }),
      ),
    );
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xf0c36a }),
    );
    marker.position.copy(stemTip);
    this.ce5Group.add(marker);
    this.ce5ColumnMid = latLonToScene(section.lat, section.lon, baseR + columnHeight * 0.5);
    this.ce5LabelAt = latLonToScene(section.lat, section.lon, baseR + columnHeight + 0.03);
    this.ce5FitPoints = [...corners, this.ce5LabelAt, stemBase, stemTip];
    this.ensureLabel("radar-ce5", "Chang'e-5 LRPR · stationary array", "radar");
  }

  async setKaguyaRadar(section: KaguyaLrs | null, visible: boolean): Promise<void> {
    this.kaguyaGroup.clear();
    this.kaguyaLabels = [];
    this.kaguyaFenceMids.clear();
    this.kaguyaFitPoints = [];
    for (const id of ["kaguya-crisium", "kaguya-serenitatis"]) {
      const label = this.labelNodes.get(id);
      if (label) label.style.display = "none";
    }
    if (!section || !visible || section.tracks.length < 1) {
      this.kaguyaGroup.visible = false;
      return;
    }
    this.kaguyaGroup.visible = true;
    const loader = new THREE.TextureLoader();
    const tex = await new Promise<THREE.Texture | null>((resolve) => {
      loader.load(dataUrl(section.texture), resolve, undefined, () => resolve(null));
    });
    if (tex) {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    }
    const fenceHeight = 0.2;
    const apparentSpanM = Math.max(1, section.apparentDepthMaxM - Math.min(0, section.apparentDepthMinM));
    const trueHeight = apparentSpanM / (MOON_RADIUS_KM * 1000);
    const exaggeration = Math.round(fenceHeight / Math.max(trueHeight, 1e-6));
    for (const track of section.tracks) {
      this.addKaguyaCurtain(track, tex, section.textureHeightPx, fenceHeight, exaggeration);
    }
  }

  private addKaguyaCurtain(
    track: KaguyaTrack,
    tex: THREE.Texture | null,
    textureHeightPx: number,
    fenceHeight: number,
    exaggeration: number,
  ): void {
    if (track.track.length < 2) return;
    const step = Math.max(1, Math.floor(track.track.length / 520));
    const samples = track.track.filter((_, i) => i % step === 0 || i === track.track.length - 1);
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const baseR = SCENE_RADIUS * 1.003;
    const vSurface = 1 - track.textureY0 / textureHeightPx;
    const vDeep = 1 - track.textureY1 / textureHeightPx;
    samples.forEach((pt, i) => {
      const base = latLonToScene(pt.lat, pt.lon, baseR);
      const top = latLonToScene(pt.lat, pt.lon, baseR + fenceHeight);
      positions.push(base.x, base.y, base.z, top.x, top.y, top.z);
      const u = i / (samples.length - 1);
      uvs.push(u, vSurface, u, vDeep);
      if (i < samples.length - 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const glow = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0xffc36a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    glow.renderOrder = 2;
    this.kaguyaGroup.add(glow);
    if (tex) {
      const radargram = new THREE.Mesh(
        geo.clone(),
        new THREE.MeshBasicMaterial({
          map: tex,
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.94,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      radargram.renderOrder = 3;
      this.kaguyaGroup.add(radargram);
    }
    const footprint = samples.map((pt) => latLonToScene(pt.lat, pt.lon, SCENE_RADIUS * 1.008));
    this.kaguyaGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(footprint), Math.max(48, footprint.length), 0.006, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xf0c36a }),
      ),
    );
    const rim = samples.map((pt) => latLonToScene(pt.lat, pt.lon, baseR + fenceHeight));
    this.kaguyaGroup.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim), Math.max(48, rim.length), 0.0045, 6, false),
        new THREE.MeshBasicMaterial({ color: 0xffe2a8 }),
      ),
    );
    const mid = samples[Math.floor(samples.length / 2)] ?? samples[0];
    const start = samples[0];
    const end = samples[samples.length - 1];
    this.kaguyaFenceMids.set(track.id, {
      mid: latLonToScene(mid.lat, mid.lon, baseR + fenceHeight * 0.5),
      dir: latLonToScene(end.lat, end.lon, 1).sub(latLonToScene(start.lat, start.lon, 1)).normalize(),
    });
    const fitStep = Math.max(1, Math.floor(samples.length / 12));
    for (let i = 0; i < samples.length; i += fitStep) {
      const pt = samples[i];
      this.kaguyaFitPoints.push(
        latLonToScene(pt.lat, pt.lon, baseR),
        latLonToScene(pt.lat, pt.lon, baseR + fenceHeight),
      );
    }
    this.kaguyaFitPoints.push(latLonToScene(end.lat, end.lon, baseR + fenceHeight));
    const labelId = `kaguya-${track.id}`;
    this.kaguyaLabels.push({
      id: labelId,
      at: latLonToScene(mid.lat, mid.lon, baseR + fenceHeight + 0.03),
    });
    this.ensureLabel(
      labelId,
      `Kaguya LRS · ${track.region} · vertical ×${exaggeration}`,
      "radar",
    );
  }

  applyAstronomy(state: LunarState, followEarth: boolean): void {
    const uniforms = moonUniforms(this.material);
    uniforms.uSunDir.value.set(state.sunDirThree.x, state.sunDirThree.y, state.sunDirThree.z);
    if (followEarth && !this.fly) {
      const dir = new THREE.Vector3(state.earthDirThree.x, state.earthDirThree.y, state.earthDirThree.z);
      this.camera.position.copy(dir.multiplyScalar(this.overviewDistance()));
      this.controls.target.set(0, 0, 0);
    }
  }

  overviewDistance(): number {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 1280);
    const h = canvas.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 800);
    return fullMoonCameraDistance(w / Math.max(h, 1));
  }

  setLabelFocus(hovered: string | null, selected: string | null, tourIds: string[] = []): void {
    this.hoveredLabelId = hovered;
    this.selectedLabelId = selected;
    this.tourLabelIds = new Set(tourIds);
  }

  screenOfWorld(pos: THREE.Vector3): { x: number; y: number } | null {
    const canvas = this.renderer.domElement;
    const projected = pos.clone().project(this.camera);
    if (projected.z > 1) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (projected.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-projected.y * 0.5 + 0.5) * rect.height,
    };
  }

  screenOfStation(id: string): { x: number; y: number } | null {
    const marker = this.stations.children.find((child) => child.userData.id === id);
    return marker ? this.screenOfWorld(marker.position) : null;
  }

  screenOfCraft(key: string): { x: number; y: number } | null {
    const view = this.craftViews.find((item) => item.data.key === key && item.marker.visible);
    return view ? this.screenOfWorld(view.marker.position) : null;
  }

  flyToLatLon(lat: number, lon: number, distance = 2.15): void {
    this.controls.minDistance = orbitMinDistance(typeof window !== "undefined" && isMobileLayout());
    const dir = latLonToScene(lat, lon, 1).normalize();
    this.startFly(dir.multiplyScalar(distance), new THREE.Vector3(0, 0, 0));
  }

  setTransect(
    samples: TransectSample[],
    start: { lat: number; lon: number },
    end: { lat: number; lon: number },
  ): void {
    this.clearTransect();
    if (samples.length < 2) return;
    this.transectSamples = samples;
    const pts = samples.map((sample) => latLonToScene(sample.lat, sample.lon, SCENE_RADIUS * 1.02));
    const curve = new THREE.CatmullRomCurve3(pts);
    const glow = new THREE.Mesh(
      new THREE.TubeGeometry(curve, Math.max(64, pts.length), 0.016, 8, false),
      new THREE.MeshBasicMaterial({
        color: 0x7ddec8,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    glow.renderOrder = 5;
    const core = new THREE.Mesh(
      new THREE.TubeGeometry(curve, Math.max(64, pts.length), 0.007, 8, false),
      new THREE.MeshBasicMaterial({ color: 0xe9fff8 }),
    );
    core.renderOrder = 6;
    this.transectGroup.add(glow, core);

    const makeEnd = (lat: number, lon: number, color: number) => {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 14, 14),
        new THREE.MeshBasicMaterial({ color }),
      );
      marker.position.copy(latLonToScene(lat, lon, SCENE_RADIUS * 1.03));
      this.transectGroup.add(marker);
      return marker.position.clone();
    };
    const a = makeEnd(start.lat, start.lon, 0xf0c36a);
    const b = makeEnd(end.lat, end.lon, 0xff8d6a);
    this.transectHover = new THREE.Mesh(
      new THREE.SphereGeometry(0.018, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x9fe8ff }),
    );
    this.transectHover.visible = false;
    this.transectGroup.add(this.transectHover);
    this.transectLabelAt = { a, b };
    this.ensureLabel("transect-a", "A", "transect");
    this.ensureLabel("transect-b", "B", "transect");
    this.buildTransectCurtain(samples);
    this.transectGroup.visible = true;
  }

  setTransectCurtainVisible(on: boolean): void {
    this.transectCurtainOn = on;
    const curtain = this.transectGroup.getObjectByName("transect-curtain");
    if (curtain) curtain.visible = on;
    if (this.transectHoverColumn) this.transectHoverColumn.visible = on && this.transectHoverColumn.visible;
  }

  transectCurtainVisible(): boolean {
    return this.transectCurtainOn && Boolean(this.transectGroup.getObjectByName("transect-curtain"));
  }

  private overlayCurtainMaterial(opacity: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity,
      depthWrite: false,
      depthTest: false,
    });
  }

  private buildTransectCurtain(samples: TransectSample[]): void {
    const group = new THREE.Group();
    group.name = "transect-curtain";
    const mantleFloor = curtainMantleFloor(samples);
    this.transectMantleFloor = mantleFloor;
    const crustPos: number[] = [];
    const crustCol: number[] = [];
    const crustIdx: number[] = [];
    const mantlePos: number[] = [];
    const mantleCol: number[] = [];
    const mantleIdx: number[] = [];
    const mohoPts: THREE.Vector3[] = [];
    const [mr0, mg0, mb0] = mantleCurtainRgb(0);
    const [mr1, mg1, mb1] = mantleCurtainRgb(1);
    samples.forEach((sample, i) => {
      const radii = curtainRadii(sample);
      const top = curtainPoint(sample, radii.surface);
      const moho = curtainPoint(sample, radii.moho);
      const mantle = curtainPoint(sample, mantleFloor);
      crustPos.push(top.x, top.y, top.z, moho.x, moho.y, moho.z);
      const [r, g, b] = bouguerCurtainRgb(sample.bouguerMgal);
      crustCol.push(r, g, b, r * 0.72, g * 0.72, b * 0.72);
      mantlePos.push(moho.x, moho.y, moho.z, mantle.x, mantle.y, mantle.z);
      mantleCol.push(mr0, mg0, mb0, mr1, mg1, mb1);
      mohoPts.push(new THREE.Vector3(moho.x, moho.y, moho.z));
      if (i < samples.length - 1) {
        const a = i * 2;
        crustIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        mantleIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const crustGeo = new THREE.BufferGeometry();
    crustGeo.setAttribute("position", new THREE.Float32BufferAttribute(crustPos, 3));
    crustGeo.setAttribute("color", new THREE.Float32BufferAttribute(crustCol, 3));
    crustGeo.setIndex(crustIdx);
    crustGeo.computeVertexNormals();
    const crust = new THREE.Mesh(crustGeo, this.overlayCurtainMaterial(0.92));
    crust.name = "transect-crust-band";
    crust.renderOrder = 4;
    group.add(crust);

    const mantleGeo = new THREE.BufferGeometry();
    mantleGeo.setAttribute("position", new THREE.Float32BufferAttribute(mantlePos, 3));
    mantleGeo.setAttribute("color", new THREE.Float32BufferAttribute(mantleCol, 3));
    mantleGeo.setIndex(mantleIdx);
    mantleGeo.computeVertexNormals();
    const mantleBand = new THREE.Mesh(mantleGeo, this.overlayCurtainMaterial(0.82));
    mantleBand.name = "upper-mantle-band";
    mantleBand.renderOrder = 5;
    group.add(mantleBand);

    if (mohoPts.length >= 2) {
      const mohoLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(mohoPts),
        new THREE.LineBasicMaterial({
          color: 0x7ddec8,
          transparent: true,
          opacity: 1,
          depthTest: false,
          depthWrite: false,
        }),
      );
      mohoLine.name = "moho-boundary-line";
      mohoLine.renderOrder = 7;
      group.add(mohoLine);
      const glow = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(mohoPts), Math.max(48, mohoPts.length), 0.009, 8, false),
        new THREE.MeshBasicMaterial({
          color: 0x9fffe8,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          depthTest: false,
        }),
      );
      glow.name = "moho-glow-tube";
      glow.renderOrder = 6;
      group.add(glow);
    }
    const hoverGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.transectHoverColumn = new THREE.Line(
      hoverGeo,
      new THREE.LineBasicMaterial({
        color: 0xfff1b0,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.transectHoverColumn.visible = false;
    this.transectHoverColumn.renderOrder = 8;
    group.add(this.transectHoverColumn);
    group.visible = this.transectCurtainOn;
    this.transectGroup.add(group);
    const fitStep = Math.max(1, Math.floor(samples.length / 16));
    this.transectFitPoints = [];
    for (let i = 0; i < samples.length; i += fitStep) {
      const sample = samples[i];
      const radii = curtainRadii(sample);
      const top = curtainPoint(sample, radii.surface);
      const mantle = curtainPoint(sample, mantleFloor);
      this.transectFitPoints.push(
        new THREE.Vector3(top.x, top.y, top.z),
        new THREE.Vector3(mantle.x, mantle.y, mantle.z),
      );
    }
    const last = samples[samples.length - 1];
    const lastRadii = curtainRadii(last);
    const lastTop = curtainPoint(last, lastRadii.surface);
    const lastMantle = curtainPoint(last, mantleFloor);
    this.transectFitPoints.push(
      new THREE.Vector3(lastTop.x, lastTop.y, lastTop.z),
      new THREE.Vector3(lastMantle.x, lastMantle.y, lastMantle.z),
    );
    const midSample = samples[Math.floor(samples.length / 2)] ?? samples[0];
    const midRadii = curtainRadii(midSample);
    const midTop = curtainPoint(midSample, midRadii.surface);
    const midMantle = curtainPoint(midSample, mantleFloor);
    this.transectCurtainMid = new THREE.Vector3(
      (midTop.x + midMantle.x) / 2,
      (midTop.y + midMantle.y) / 2,
      (midTop.z + midMantle.z) / 2,
    );
    const startTop = curtainPoint(samples[0], curtainRadii(samples[0]).surface);
    this.transectTraverseDir = new THREE.Vector3(lastTop.x, lastTop.y, lastTop.z)
      .sub(new THREE.Vector3(startTop.x, startTop.y, startTop.z))
      .normalize();
  }

  setTransectHover(lat: number | null, lon: number | null): void {
    if (!this.transectHover) return;
    if (lat == null || lon == null) {
      this.transectHover.visible = false;
      if (this.transectHoverColumn) this.transectHoverColumn.visible = false;
      return;
    }
    this.transectHover.position.copy(latLonToScene(lat, lon, SCENE_RADIUS * 1.035));
    this.transectHover.visible = true;
    const sample =
      this.transectSamples.find((item) => Math.abs(item.lat - lat) < 1e-6 && Math.abs(item.lon - lon) < 1e-6) ??
      this.transectSamples.reduce<TransectSample | null>((best, item) => {
        if (!best) return item;
        const d = Math.hypot(item.lat - lat, item.lon - lon);
        const bd = Math.hypot(best.lat - lat, best.lon - lon);
        return d < bd ? item : best;
      }, null);
    if (sample && this.transectHoverColumn) {
      const radii = curtainRadii(sample);
      const top = curtainPoint(sample, radii.surface * 1.01);
      const bot = curtainPoint(sample, this.transectMantleFloor);
      this.transectHoverColumn.geometry.dispose();
      this.transectHoverColumn.geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(top.x, top.y, top.z),
        new THREE.Vector3(bot.x, bot.y, bot.z),
      ]);
      this.transectHoverColumn.visible = this.transectCurtainOn;
    }
  }

  clearTransect(): void {
    this.transectGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | undefined;
      mat?.dispose();
    });
    this.transectGroup.clear();
    this.transectHover = null;
    this.transectHoverColumn = null;
    this.transectSamples = [];
    this.transectLabelAt = null;
    this.transectFitPoints = [];
    this.transectCurtainMid = null;
    this.transectTraverseDir = null;
    this.transectMantleFloor = 0.5;
    for (const id of ["transect-a", "transect-b"]) {
      const label = this.labelNodes.get(id);
      if (label) label.style.display = "none";
    }
  }

  flyToTransect(
    start: { lat: number; lon: number },
    end: { lat: number; lon: number },
    mid: { lat: number; lon: number },
    lengthKm: number,
  ): void {
    const a = latLonToScene(start.lat, start.lon, 1).normalize();
    const b = latLonToScene(end.lat, end.lon, 1).normalize();
    const along =
      this.transectTraverseDir?.clone() ??
      b.clone().sub(a);
    if (along.lengthSq() < 1e-8) along.copy(latLonToScene(mid.lat, mid.lon, 1));
    along.normalize();
    const curtainMid =
      this.transectCurtainMid ??
      latLonToScene(mid.lat, mid.lon, SCENE_RADIUS * 0.92);
    const points = this.transectFitPoints.length
      ? this.transectFitPoints
      : [
          latLonToScene(start.lat, start.lon, SCENE_RADIUS * 1.02),
          latLonToScene(end.lat, end.lon, SCENE_RADIUS * 1.02),
          curtainMid,
        ];
    const midWindow = this.transectMidFitPoints();
    const distance = THREE.MathUtils.clamp(1.05 + lengthKm / 4800, 1.18, 1.85);
    this.frameTransectCurtain(curtainMid, along, distance, midWindow.length ? midWindow : points);
  }

  private frameTransectCurtain(
    mid: THREE.Vector3,
    traverseDir: THREE.Vector3,
    distance: number,
    fitPoints: THREE.Vector3[],
  ): void {
    const site = mid.clone().normalize();
    const along = traverseDir.clone().sub(site.clone().multiplyScalar(traverseDir.dot(site)));
    if (along.lengthSq() < 1e-8) along.set(0, 1, 0);
    along.normalize();
    const side = new THREE.Vector3().crossVectors(site, along).normalize();
    const oblique = THREE.MathUtils.degToRad(55);
    const viewDir = site
      .clone()
      .multiplyScalar(Math.cos(oblique))
      .addScaledVector(side, Math.sin(oblique))
      .normalize();
    const mobile = typeof window !== "undefined" && isMobileLayout();
    const dist = mobile ? distance * 1.2 : distance;
    const cameraPos = mid.clone().addScaledVector(viewDir, dist);
    const target = mid.clone();
    this.controls.minDistance = orbitMinDistance(mobile, true);
    this.placeCurtainInSafeViewport(cameraPos, target, fitPoints, viewDir);
    if (mobile) this.liftPointsIntoMobileSafeBand(cameraPos, target, fitPoints);
    this.startFly(cameraPos, target);
  }

  private liftPointsIntoMobileSafeBand(
    cameraPos: THREE.Vector3,
    target: THREE.Vector3,
    points: THREE.Vector3[],
  ): void {
    if (!points.length) return;
    const canvas = this.renderer.domElement;
    const h = canvas.clientHeight || window.innerHeight;
    const safeBottom = h * 0.55;
    const probe = this.camera.clone();
    const projectY = (pt: THREE.Vector3) => {
      probe.position.copy(cameraPos);
      probe.lookAt(target);
      probe.updateMatrixWorld(true);
      probe.updateProjectionMatrix();
      const p = pt.clone().project(probe);
      return (-p.y * 0.5 + 0.5) * h;
    };
    let maxY = -Infinity;
    for (const pt of points) maxY = Math.max(maxY, projectY(pt));
    if (!Number.isFinite(maxY) || maxY <= safeBottom - 18) return;
    const overflow = maxY - (safeBottom - 28);
    const dist = cameraPos.distanceTo(target);
    const worldPerPx = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * dist) / Math.max(h, 1);
    const forward = target.clone().sub(cameraPos).normalize();
    const worldUp = Math.abs(forward.y) < 0.92 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const right = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();
    const shift = up.multiplyScalar(overflow * worldPerPx);
    cameraPos.add(shift);
    target.add(shift);
  }

  private transectMidFitPoints(): THREE.Vector3[] {
    if (this.transectSamples.length < 2) return this.transectFitPoints;
    const n = this.transectSamples.length;
    const i0 = Math.floor(n * 0.28);
    const i1 = Math.max(i0 + 1, Math.floor(n * 0.72));
    const pts: THREE.Vector3[] = [];
    const step = Math.max(1, Math.floor((i1 - i0) / 10));
    for (let i = i0; i <= i1; i += step) {
      const sample = this.transectSamples[i];
      const radii = curtainRadii(sample);
      const top = curtainPoint(sample, radii.surface);
      const moho = curtainPoint(sample, radii.moho);
      const mantle = curtainPoint(sample, this.transectMantleFloor);
      pts.push(
        new THREE.Vector3(top.x, top.y, top.z),
        new THREE.Vector3(moho.x, moho.y, moho.z),
        new THREE.Vector3(mantle.x, mantle.y, mantle.z),
      );
    }
    return pts;
  }

  flyToRadar(section: RadarSection): void {
    const mid =
      this.radarFenceMid ??
      latLonToScene(section.landing.lat, section.landing.lon, SCENE_RADIUS * 1.002 + 0.11);
    const dir =
      this.radarTraverseDir ??
      latLonToScene(section.track[section.track.length - 1]?.lat ?? section.landing.lat, section.track[section.track.length - 1]?.lon ?? section.landing.lon, 1)
        .sub(latLonToScene(section.track[0]?.lat ?? section.landing.lat, section.track[0]?.lon ?? section.landing.lon, 1))
        .normalize();
    const points = this.radarFitPoints.length ? this.radarFitPoints : [mid];
    this.frameCurtain(mid, dir, 1.35, points);
  }

  flyToCe3(section: Ce3Lpr): void {
    const mid =
      this.ce3FenceMid ?? latLonToScene(section.lat, section.lon, SCENE_RADIUS * 1.002 + 0.1);
    const dir =
      this.ce3TraverseDir ??
      latLonToScene(section.lat, section.lon + 0.2, 1).sub(latLonToScene(section.lat, section.lon, 1)).normalize();
    const points = this.ce3FitPoints.length ? this.ce3FitPoints : [mid];
    this.frameCurtain(mid, dir, 1.35, points);
  }

  flyToCe5(section: Ce5Lrpr): void {
    const mid =
      this.ce5ColumnMid ?? latLonToScene(section.lat, section.lon, SCENE_RADIUS * 1.004 + 0.11);
    const dir = latLonToScene(section.lat, section.lon + 0.4, 1)
      .sub(latLonToScene(section.lat, section.lon - 0.4, 1))
      .normalize();
    const points = this.ce5FitPoints.length ? this.ce5FitPoints : [mid];
    this.frameCurtain(mid, dir, 1.35, points);
  }

  flyToKaguya(track: KaguyaTrack): void {
    this.flyToKaguyaOverview(track.id);
  }

  flyToKaguyaOverview(focusId?: string): void {
    void focusId;
    const points: THREE.Vector3[] = [];
    let mid = new THREE.Vector3();
    let dir = new THREE.Vector3(0, 1, 0);
    let n = 0;
    for (const id of this.kaguyaFenceMids.keys()) {
      const stored = this.kaguyaFenceMids.get(id);
      if (!stored) continue;
      points.push(stored.mid, stored.mid.clone().normalize().multiplyScalar(SCENE_RADIUS * 1.003 + 0.2));
      mid.add(stored.mid);
      dir.add(stored.dir);
      n++;
    }
    for (const label of this.kaguyaLabels) points.push(label.at);
    for (const pt of this.kaguyaFitPoints) points.push(pt);
    if (!n) return;
    mid.multiplyScalar(1 / n);
    if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
    else dir.normalize();
    this.frameCurtain(mid, dir, 2.35, points.length ? points : [mid]);
  }

  private frameCurtain(mid: THREE.Vector3, traverseDir: THREE.Vector3, distance: number, fitPoints: THREE.Vector3[]): void {
    const site = mid.clone().normalize();
    const along = traverseDir.clone().sub(site.clone().multiplyScalar(traverseDir.dot(site)));
    if (along.lengthSq() < 1e-8) along.set(0, 1, 0);
    along.normalize();
    const side = new THREE.Vector3().crossVectors(site, along).normalize();
    const oblique = THREE.MathUtils.degToRad(45);
    const viewDir = site
      .clone()
      .multiplyScalar(Math.cos(oblique))
      .addScaledVector(side, Math.sin(oblique))
      .normalize();
    const mobile = typeof window !== "undefined" && isMobileLayout();
    const dist = mobile ? distance * 1.35 : distance;
    const cameraPos = mid.clone().addScaledVector(viewDir, dist);
    const target = mid.clone();
    this.controls.minDistance = orbitMinDistance(mobile, true);
    this.placeCurtainInSafeViewport(cameraPos, target, fitPoints, viewDir);
    this.startFly(cameraPos, target);
  }

  radarScreenState(): {
    safe: { left: number; top: number; right: number; bottom: number };
    points: Array<{ x: number; y: number }>;
    labels: Array<{ id: string; left: number; top: number; right: number; bottom: number; visible: boolean }>;
  } {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const points = this.activeRadarFitPoints().map((pt) => {
      const p = pt.clone().project(this.camera);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    });
    const labels = ["radar-ce4", "radar-ce3", "radar-ce5", "kaguya-crisium", "kaguya-serenitatis"].map((id) => {
      const el = this.labelNodes.get(id);
      const visible = Boolean(el && el.style.display !== "none");
      const box = el?.getBoundingClientRect();
      return {
        id,
        left: box?.left ?? 0,
        top: box?.top ?? 0,
        right: box?.right ?? 0,
        bottom: box?.bottom ?? 0,
        visible,
      };
    });
    return { safe: labelSafeRect(w, h), points, labels };
  }

  private activeRadarFitPoints(): THREE.Vector3[] {
    if (this.kaguyaGroup.visible && this.kaguyaFitPoints.length) {
      return [...this.kaguyaFitPoints, ...this.kaguyaLabels.map((item) => item.at)];
    }
    if (this.ce3Group.visible && this.ce3FitPoints.length) return this.ce3FitPoints;
    if (this.ce5Group.visible && this.ce5FitPoints.length) return this.ce5FitPoints;
    if (this.radarGroup.visible && this.radarFitPoints.length) return this.radarFitPoints;
    return [];
  }

  private placeCurtainInSafeViewport(
    cameraPos: THREE.Vector3,
    target: THREE.Vector3,
    points: THREE.Vector3[],
    viewDir: THREE.Vector3,
  ): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const safe = labelSafeRect(w, h);
    const probe = this.camera.clone();
    const project = (pt: THREE.Vector3) => {
      probe.position.copy(cameraPos);
      probe.lookAt(target);
      probe.updateMatrixWorld(true);
      probe.updateProjectionMatrix();
      const p = pt.clone().project(probe);
      return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
    };
    const margin = 14;
    const curtainBounds = () => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of points) {
        const s = project(pt);
        if (![s.x, s.y].every(Number.isFinite)) return null;
        minX = Math.min(minX, s.x);
        maxX = Math.max(maxX, s.x);
        minY = Math.min(minY, s.y);
        maxY = Math.max(maxY, s.y);
      }
      return { minX, maxX, minY, maxY };
    };
    for (let i = 0; i < 8; i++) {
      const box = curtainBounds();
      if (!box) return;
      const safeW = Math.max(80, safe.right - safe.left);
      const safeH = Math.max(80, safe.bottom - safe.top);
      if (box.maxX - box.minX > safeW - margin * 2 || box.maxY - box.minY > safeH - margin * 2) {
        const next = Math.min(6.5, Math.max(0.25, cameraPos.distanceTo(target) * 1.12));
        const offset = cameraPos.clone().sub(target);
        if (offset.lengthSq() < 1e-8) offset.copy(viewDir);
        else offset.normalize();
        cameraPos.copy(target).addScaledVector(offset, next);
        continue;
      }
      break;
    }
    const applyShift = (dx: number, dy: number, signX: number, signY: number) => {
      const forward = target.clone().sub(cameraPos).normalize();
      const worldUp = Math.abs(forward.y) < 0.92 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const right = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(right, forward).normalize();
      const dist = cameraPos.distanceTo(target);
      const worldPerPx = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * dist) / Math.max(h, 1);
      const shift = right.multiplyScalar(signX * dx * worldPerPx).add(up.multiplyScalar(signY * dy * worldPerPx));
      if (![shift.x, shift.y, shift.z].every(Number.isFinite)) return false;
      cameraPos.add(shift);
      target.add(shift);
      return true;
    };
    let signX = -1;
    let signY = -1;
    for (let i = 0; i < 8; i++) {
      const box = curtainBounds();
      if (!box) return;
      const cx = (box.minX + box.maxX) / 2;
      const cy = (box.minY + box.maxY) / 2;
      const desiredX = (Math.max(12, safe.left) + Math.min(w - 12, safe.right)) / 2;
      const desiredY = (safe.top + safe.bottom) / 2;
      const dx = desiredX - cx;
      const dy = desiredY - cy;
      const inside =
        box.minX >= safe.left + 4 &&
        box.maxX <= safe.right - 4 &&
        box.minY >= safe.top + 4 &&
        box.maxY <= safe.bottom - 4;
      if (inside && Math.abs(dx) < 8 && Math.abs(dy) < 8) break;
      const before = Math.hypot(dx, dy);
      const camBefore = cameraPos.clone();
      const tgtBefore = target.clone();
      if (!applyShift(dx, dy, signX, signY)) return;
      const afterBox = curtainBounds();
      if (!afterBox) return;
      const after = Math.hypot(desiredX - (afterBox.minX + afterBox.maxX) / 2, desiredY - (afterBox.minY + afterBox.maxY) / 2);
      if (after > before + 1) {
        cameraPos.copy(camBefore);
        target.copy(tgtBefore);
        signX *= -1;
        signY *= -1;
        if (!applyShift(dx, dy, signX, signY)) return;
      }
    }
    for (let i = 0; i < 8; i++) {
      const box = curtainBounds();
      if (!box) return;
      let dx = 0;
      let dy = 0;
      const leftEdge = Math.max(12, safe.left + 8);
      const rightEdge = Math.min(w - 12, safe.right - 8);
      if (box.minX < leftEdge) dx = leftEdge - box.minX;
      else if (box.maxX > rightEdge) dx = rightEdge - box.maxX;
      if (box.minY < safe.top + 8) dy = safe.top + 8 - box.minY;
      else if (box.maxY > safe.bottom - 8) dy = safe.bottom - 8 - box.maxY;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) break;
      const camBefore = cameraPos.clone();
      const tgtBefore = target.clone();
      const beforeClip = Math.max(0, leftEdge - box.minX) + Math.max(0, box.maxX - rightEdge);
      if (!applyShift(dx, dy, signX, signY)) return;
      const afterBox = curtainBounds();
      if (!afterBox) return;
      const afterClip = Math.max(0, leftEdge - afterBox.minX) + Math.max(0, afterBox.maxX - rightEdge);
      if (afterClip > beforeClip + 0.5) {
        cameraPos.copy(camBefore);
        target.copy(tgtBefore);
        signX *= -1;
        if (!applyShift(dx, dy, signX, signY)) return;
      }
    }
  }

  private startFly(to: THREE.Vector3, target: THREE.Vector3): void {
    this.fly = {
      from: this.camera.position.clone(),
      to: to.clone(),
      fromTarget: this.controls.target.clone(),
      target: target.clone(),
      start: performance.now(),
      duration: 900,
    };
  }

  clearWavefront(): void {
    if (!this.wave) return;
    this.scene.remove(this.wave);
    this.wave.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | undefined;
      mat?.dispose();
    });
    this.wave = null;
  }

  showWavefront(event: MoonEvent, progress: number): void {
    this.clearWavefront();
    if (progress <= 0 || event.lat == null || event.lon == null) return;
    const maxDeg = 140;
    const radiusDeg = Math.max(0.4, progress * maxDeg);
    const pts: THREE.Vector3[] = [];
    const origin = latLonToScene(event.lat, event.lon, 1).normalize();
    const helper = Math.abs(origin.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const tangent = new THREE.Vector3().crossVectors(origin, helper).normalize();
    const bitangent = new THREE.Vector3().crossVectors(origin, tangent).normalize();
    const ang = THREE.MathUtils.degToRad(radiusDeg);
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      const dir = origin
        .clone()
        .multiplyScalar(Math.cos(ang))
        .addScaledVector(tangent, Math.sin(ang) * Math.cos(a))
        .addScaledVector(bitangent, Math.sin(ang) * Math.sin(a))
        .normalize();
      pts.push(dir.multiplyScalar(SCENE_RADIUS * 1.018));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    this.wave = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 160, 0.012, 8, true),
      new THREE.MeshBasicMaterial({ color: 0xffc14d }),
    );
    this.scene.add(this.wave);
  }

  pickLatLon(clientX: number, clientY: number, canvas: HTMLCanvasElement): { lat: number; lon: number } | null {
    const rect = canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const moonHit = this.raycaster.intersectObject(this.moon, false)[0];
    if (!moonHit) return null;
    return sceneToLatLon(moonHit.point);
  }

  pick(clientX: number, clientY: number, canvas: HTMLCanvasElement): ScenePick | null {
    const rect = canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const objects = [
      ...this.stations.children,
      ...this.eventBatches.filter((b) => b.mesh.visible).map((b) => b.mesh),
      ...this.craftGroup.children.filter((c) => c instanceof THREE.Mesh),
      ...(this.missionsGroup.visible ? this.missionsGroup.children : []),
    ];
    const hits = this.raycaster.intersectObjects(objects, false);
    if (hits[0]) {
      const resolved = this.resolveHit(hits[0]);
      if (resolved) return resolved;
    }
    if (isTouchUi()) {
      const slop = this.nearestScreenPick(clientX, clientY, canvas, MOBILE_PICK_RADIUS_PX);
      if (slop) return slop;
    }
    const moonHit = this.raycaster.intersectObject(this.moon, false)[0];
    if (moonHit) {
      const ll = sceneToLatLon(moonHit.point);
      return {
        kind: "surface",
        id: "surface",
        label: "Lunar surface",
        detail: `${ll.lat.toFixed(2)}°, ${ll.lon.toFixed(2)}°E`,
      };
    }
    return null;
  }

  resetView(): void {
    this.fly = null;
    this.controls.minDistance = orbitMinDistance(typeof window !== "undefined" && isMobileLayout());
    const dist = this.overviewDistance();
    this.camera.position.set(0, 0.12 * dist, dist);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  applyInputProfile(): void {
    const touch = isTouchUi();
    const mobile = typeof window !== "undefined" && isMobileLayout();
    this.controls.enableDamping = true;
    this.controls.dampingFactor = touch ? 0.08 : 0.05;
    this.controls.rotateSpeed = touch ? 0.62 : 1;
    this.controls.zoomSpeed = touch ? 0.88 : 1;
    this.controls.enablePan = !touch;
    if (mobile) this.controls.minDistance = Math.max(this.controls.minDistance, orbitMinDistance(true, true));
    else if (this.controls.minDistance < 1.12) this.controls.minDistance = Math.max(this.controls.minDistance, 0.18);
    this.renderer.setPixelRatio(rendererPixelRatio(window.devicePixelRatio || 1, touch));
  }

  private craftPickDetail(id: string, altKm: number, ll: { lat: number; lon: number }): string {
    const fix = this.craftFixes.find((item) => item.key === id);
    const speed = fix?.speedKmS;
    const speedText = speed == null ? "speed unavailable" : `${speed.toFixed(2)} km/s`;
    return `alt ${altKm.toFixed(0)} km · ${speedText} · ground ${ll.lat.toFixed(1)}°, ${ll.lon.toFixed(1)}°E`;
  }

  resize(): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    this.applyInputProfile();
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private resolveHit(hit: THREE.Intersection): ScenePick | null {
    if (hit.object.userData.kind === "event-batch" && hit.instanceId != null) {
      const batch = this.eventBatches.find((b) => b.mesh === hit.object);
      const id = batch?.ids[hit.instanceId];
      const event = this.catalogEvents.find((e) => e.id === id);
      if (event) {
        return {
          kind: "event",
          id: event.id,
          label: event.name,
          detail: `${event.type.replaceAll("_", " ")} · ${event.time}`,
        };
      }
    }
    const data = hit.object.userData as { kind: ScenePick["kind"]; id: string };
    if (data.kind === "station") {
      const station = this.catalogStations.find((s) => s.id === data.id);
      return {
        kind: "station",
        id: data.id,
        label: station?.name ?? data.id,
        detail: station ? `${station.lat.toFixed(2)}°, ${station.lon.toFixed(2)}°E` : "",
      };
    }
    if (data.kind === "craft") {
      const craft = this.craftViews.find((c) => c.data.key === data.id);
      const p = hit.object.position;
      const alt = p.length() * MOON_RADIUS_KM - MOON_RADIUS_KM;
      const ll = sceneToLatLon(p);
      return {
        kind: "craft",
        id: data.id,
        label: craft?.data.name ?? data.id,
        detail: this.craftPickDetail(data.id, alt, ll),
      };
    }
    if (data.kind === "mission") {
      const mission = this.catalogMissions.find((m) => m.id === data.id);
      return {
        kind: "mission",
        id: data.id,
        label: mission?.name ?? data.id,
        detail: mission
          ? `${mission.agency} · ${mission.date} · ${mission.lat.toFixed(3)}°, ${mission.lon.toFixed(3)}°E`
          : "",
      };
    }
    return null;
  }

  private nearestScreenPick(
    clientX: number,
    clientY: number,
    canvas: HTMLCanvasElement,
    radiusPx: number,
  ): ScenePick | null {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const w = rect.width;
    const h = rect.height;
    const camDir = this.camera.position.clone().normalize();
    const candidates: Array<ScenePick & { x: number; y: number; visible: boolean }> = [];
    const consider = (world: THREE.Vector3, pick: ScenePick) => {
      if (world.clone().normalize().dot(camDir) < 0.08) return;
      const projected = world.clone().project(this.camera);
      if (projected.z < -1 || projected.z > 1) return;
      candidates.push({
        ...pick,
        x: (projected.x * 0.5 + 0.5) * w,
        y: (-projected.y * 0.5 + 0.5) * h,
        visible: true,
      });
    };
    for (const child of this.stations.children) {
      const data = child.userData as { kind?: string; id?: string };
      if (data.kind !== "station" || !data.id) continue;
      const station = this.catalogStations.find((s) => s.id === data.id);
      consider(child.position, {
        kind: "station",
        id: data.id,
        label: station?.name ?? data.id,
        detail: station ? `${station.lat.toFixed(2)}°, ${station.lon.toFixed(2)}°E` : "",
      });
    }
    const dummy = new THREE.Object3D();
    for (const batch of this.eventBatches) {
      if (!batch.mesh.visible) continue;
      for (let i = 0; i < batch.ids.length; i++) {
        batch.mesh.getMatrixAt(i, dummy.matrix);
        dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
        const event = this.catalogEvents.find((e) => e.id === batch.ids[i]);
        if (!event) continue;
        consider(dummy.position, {
          kind: "event",
          id: event.id,
          label: event.name,
          detail: `${event.type.replaceAll("_", " ")} · ${event.time}`,
        });
      }
    }
    for (const child of this.craftGroup.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const data = child.userData as { kind?: string; id?: string };
      if (data.kind !== "craft" || !data.id) continue;
      const craft = this.craftViews.find((c) => c.data.key === data.id);
      const p = child.position;
      const alt = p.length() * MOON_RADIUS_KM - MOON_RADIUS_KM;
      const ll = sceneToLatLon(p);
      consider(p, {
        kind: "craft",
        id: data.id,
        label: craft?.data.name ?? data.id,
        detail: this.craftPickDetail(data.id, alt, ll),
      });
    }
    if (this.missionsGroup.visible) {
      for (const child of this.missionsGroup.children) {
        if (!(child instanceof THREE.Mesh) || child.geometry.type !== "SphereGeometry") continue;
        const data = child.userData as { kind?: string; id?: string };
        if (data.kind !== "mission" || !data.id) continue;
        const mission = this.catalogMissions.find((m) => m.id === data.id);
        consider(child.position, {
          kind: "mission",
          id: data.id,
          label: mission?.name ?? data.id,
          detail: mission
            ? `${mission.agency} · ${mission.date} · ${mission.lat.toFixed(3)}°, ${mission.lon.toFixed(3)}°E`
            : "",
        });
      }
    }
    return nearestWithinRadius(candidates, x, y, radiusPx);
  }

  render(): void {
    if (this.fly) {
      const u = Math.min(1, (performance.now() - this.fly.start) / this.fly.duration);
      const k = 1 - Math.pow(1 - u, 3);
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, k);
      this.controls.target.lerpVectors(this.fly.fromTarget, this.fly.target, k);
      if (u >= 1) this.fly = null;
    }
    this.controls.update();
    if (typeof window !== "undefined" && isMobileLayout()) {
      const dist = this.camera.position.length();
      if (dist < this.controls.minDistance) this.camera.position.setLength(this.controls.minDistance);
    }
    if (this.cutaway > 0.01 || (this.raysEnabled && this.selectedEvent)) this.syncClipPlane();
    else {
      const uniforms = moonUniforms(this.material);
      uniforms.uOpacity.value = 1;
      uniforms.uClipOn.value = 0;
      this.material.depthWrite = true;
      this.interior.visible = false;
    }
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
  }

  private buildInterior(): void {
    this.interior.clear();
    this.interiorLabels = [];
    for (const layer of INTERIOR_LAYERS) {
      const radius = Math.max(0.04, layer.radiusOuterKm / INTERIOR_RADIUS_KM);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, layer.id === "crust" ? 64 : 48, layer.id === "crust" ? 48 : 32),
        this.interiorMaterial(layer.color),
      );
      mesh.userData = { layerId: layer.id };
      this.interior.add(mesh);
      const labelAt = latLonToScene(8, 20, radius * 0.98);
      this.interiorLabels.push({ id: `interior-${layer.id}`, at: labelAt });
      this.ensureLabel(
        `interior-${layer.id}`,
        `${layer.name} · ${layer.depthMinKm.toFixed(0)}–${layer.depthMaxKm.toFixed(0)} km`,
        "interior",
      );
    }
    this.interior.visible = false;
  }

  private moonFixedKmToScenePoint(p: { x: number; y: number; z: number }): THREE.Vector3 {
    return moonFixedKmToScene(p.x, p.y, p.z);
  }

  private clearRays(): void {
    this.rayGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | undefined;
      mat?.dispose();
    });
    this.rayGroup.clear();
    this.rayPulses = [];
  }

  private rebuildRays(): void {
    this.clearRays();
    const event = this.selectedEvent;
    if (!event || event.lat == null || event.lon == null) {
      this.syncRayVisibility();
      return;
    }
    const stations = new Map(this.catalogStations.map((s) => [s.id, s]));
    const seen = new Set<string>();
    for (const trace of this.selectedTraces) {
      if (seen.has(trace.station)) continue;
      seen.add(trace.station);
      const station = stations.get(trace.station);
      if (!station) continue;
      const pred = predictArrivals(event.lat, event.lon, event.depthKm, station.lat, station.lon);
      if (pred.sPath) this.addRayTube(pred.sPath, 0xf0b429, 0.008);
      if (pred.pPath) this.addRayTube(pred.pPath, 0x4de2ff, 0.005);
    }
    this.syncRayVisibility();
    this.syncClipPlane();
  }

  private addRayTube(path: RayPath, color: number, radius: number): void {
    if (path.pointsKm.length < 2) return;
    const pts = path.pointsKm.map((p) => this.moonFixedKmToScenePoint(p));
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, Math.max(32, pts.length), radius, 7, false),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthWrite: false }),
    );
    tube.renderOrder = 4;
    this.rayGroup.add(tube);
    const pulse = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 2.4, 10, 10),
      new THREE.MeshBasicMaterial({ color }),
    );
    pulse.visible = false;
    this.rayGroup.add(pulse);
    this.rayPulses.push({ mesh: pulse, path, travelTimeS: path.travelTimeS });
  }

  private updateRayPulses(): void {
    for (const item of this.rayPulses) {
      if (this.lunarReplayS < 0 || item.travelTimeS <= 0) {
        item.mesh.visible = false;
        continue;
      }
      const frac = Math.min(1, this.lunarReplayS / item.travelTimeS);
      const p = pointAlongPath(item.path.pointsKm, frac);
      item.mesh.position.copy(this.moonFixedKmToScenePoint(p));
      item.mesh.visible = this.rayGroup.visible && this.lunarReplayS >= 0 && frac < 1.02;
    }
  }

  private syncRayVisibility(): void {
    const show = this.raysEnabled && this.selectedEvent != null && this.rayPulses.length > 0;
    this.rayGroup.visible = show;
    this.updateRayPulses();
  }

  private syncInteriorLegendLabels(): void {
    const show = this.interior.visible;
    for (const item of this.interiorLabels) {
      const el = this.labelNodes.get(item.id);
      if (el && !show) el.style.display = "none";
    }
  }

  private interiorMaterial(color: number): THREE.ShaderMaterial {
    const uniforms = moonUniforms(this.material);
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uClipNormal: uniforms.uClipNormal,
        uClipConst: uniforms.uClipConst,
        uClipOn: uniforms.uClipOn,
      },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform vec3 uClipNormal;
        uniform float uClipConst;
        uniform float uClipOn;
        varying vec3 vWorld;
        void main() {
          if (uClipOn > 0.5 && dot(vWorld, normalize(uClipNormal)) > uClipConst) discard;
          float shade = 0.55 + 0.45 * max(dot(normalize(vWorld), normalize(uClipNormal)), 0.0);
          gl_FragColor = vec4(uColor * shade, 1.0);
        }
      `,
    });
  }

  private ensureLabel(id: string, text: string, cls: string): void {
    let el = this.labelNodes.get(id);
    if (!el) {
      el = document.createElement("div");
      el.className = `map-label ${cls}`;
      el.dataset.labelId = id;
      this.labelRoot.appendChild(el);
      this.labelNodes.set(id, el);
    }
    el.textContent = text;
  }

  private updateLabels(): void {
    const canvas = this.renderer.domElement;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const safe = labelSafeRect(w, h);
    const placed: Array<LabelBox & { el: HTMLElement }> = [];
    const project = (
      id: string,
      pos: THREE.Vector3,
      el: HTMLElement | undefined,
      visible: boolean,
      kind: "station" | "craft" | "mission" | "other",
      requireFacing = true,
    ) => {
      if (!el) return;
      if (!visible) {
        el.style.display = "none";
        return;
      }
      const p = pos.clone().project(this.camera);
      const behind = p.z > 1;
      const x = (p.x * 0.5 + 0.5) * w;
      const y = (-p.y * 0.5 + 0.5) * h;
      const facing = pos.clone().normalize().dot(this.camera.position.clone().normalize()) > 0.05;
      el.style.display = "block";
      const lw = el.offsetWidth || 96;
      const lh = el.offsetHeight || 14;
      const nearView = x > -lw && y > -lh && x < w + lw && y < h + lh;
      if (behind || (requireFacing && !facing) || !nearView) {
        el.style.display = "none";
        return;
      }
      const cx = THREE.MathUtils.clamp(x, safe.left, Math.max(safe.left, safe.right - lw));
      const cy = THREE.MathUtils.clamp(y, safe.top, Math.max(safe.top, safe.bottom - lh));
      placed.push({
        id,
        el,
        x: cx,
        y: cy,
        w: lw,
        h: lh,
        priority: labelPriority({
          hovered: this.hoveredLabelId === id,
          selected: this.selectedLabelId === id,
          tourOrRadar: this.tourLabelIds.has(id) || kind === "other" && (id.startsWith("radar-") || id.startsWith("kaguya-")),
          kind,
        }),
      });
    };

    for (const child of this.stations.children) {
      const id = `station-${child.userData.id}`;
      project(id, child.position, this.labelNodes.get(id), true, "station");
    }
    for (const view of this.craftViews) {
      const id = `craft-${view.data.key}`;
      project(
        id,
        view.marker.position,
        this.labelNodes.get(id),
        this.craftGroup.visible && view.marker.visible,
        "craft",
      );
    }
    if (this.radarLabelAt) {
      project("radar-ce4", this.radarLabelAt, this.labelNodes.get("radar-ce4"), this.radarGroup.visible, "other");
    }
    if (this.ce3LabelAt) {
      project("radar-ce3", this.ce3LabelAt, this.labelNodes.get("radar-ce3"), this.ce3Group.visible, "other");
    }
    if (this.ce5LabelAt) {
      project("radar-ce5", this.ce5LabelAt, this.labelNodes.get("radar-ce5"), this.ce5Group.visible, "other");
    }
    for (const item of this.kaguyaLabels) {
      project(item.id, item.at, this.labelNodes.get(item.id), this.kaguyaGroup.visible, "other");
    }
    for (const item of this.interiorLabels) {
      project(item.id, item.at, this.labelNodes.get(item.id), false, "other", true);
    }
    if (this.transectLabelAt) {
      project("transect-a", this.transectLabelAt.a, this.labelNodes.get("transect-a"), this.transectGroup.visible, "other");
      project("transect-b", this.transectLabelAt.b, this.labelNodes.get("transect-b"), this.transectGroup.visible, "other");
    }
    if (this.missionsGroup.visible) {
      for (const child of this.missionsGroup.children) {
        if (child.userData.kind !== "mission") continue;
        if (!(child instanceof THREE.Mesh) || child.geometry.type !== "SphereGeometry") continue;
        const id = `mission-${child.userData.id}`;
        project(id, child.position, this.labelNodes.get(id), true, "mission");
      }
    } else {
      for (const mission of this.catalogMissions) {
        const el = this.labelNodes.get(`mission-${mission.id}`);
        if (el) el.style.display = "none";
      }
    }

    const keep = cullOverlappingLabels(placed);
    for (const item of placed) {
      if (!keep.has(item.id)) {
        item.el.style.display = "none";
        continue;
      }
      item.el.style.display = "block";
      item.el.style.transform = `translate(${item.x}px, ${item.y}px)`;
    }
  }
}

function labelSafeRect(w: number, h: number): { left: number; top: number; right: number; bottom: number } {
  const pad = 8;
  let left = pad;
  let top = pad;
  let right = w - pad;
  let bottom = h - pad;
  const topbar = document.querySelector(".topbar");
  if (topbar) top = Math.max(top, topbar.getBoundingClientRect().bottom + (w < 768 ? 18 : 8));
  const mobileTour = document.getElementById("mobile-tour-bar");
  if (mobileTour && !mobileTour.hidden && getComputedStyle(mobileTour).display !== "none") {
    top = Math.max(top, mobileTour.getBoundingClientRect().bottom + 6);
  }
  const scrubber = document.getElementById("time-scrubber");
  if (scrubber && !scrubber.hidden && getComputedStyle(scrubber).display !== "none" && !scrubber.closest("#mobile-sheet")) {
    top = Math.max(top, scrubber.getBoundingClientRect().bottom + 6);
  }
  const player = document.getElementById("player");
  if (player && getComputedStyle(player).display !== "none" && !player.closest("#mobile-sheet")) {
    const box = player.getBoundingClientRect();
    if (box.height > 0) bottom = Math.min(bottom, box.top - 6);
  }
  const mobile = document.getElementById("mobile-bar");
  if (mobile && getComputedStyle(mobile).display !== "none") {
    bottom = Math.min(bottom, mobile.getBoundingClientRect().top - 6);
  }
  const sheet = document.getElementById("mobile-sheet");
  if (sheet && !sheet.hidden && getComputedStyle(sheet).display !== "none") {
    bottom = Math.min(bottom, sheet.getBoundingClientRect().top - 6);
    if (w < 768) bottom = Math.min(bottom, h * 0.55);
  }
  const radar = document.getElementById("radar-panel");
  if (radar && !radar.hidden) {
    const box = radar.getBoundingClientRect();
    if (w < 768 || box.width > w * 0.7) bottom = Math.min(bottom, box.top - 6);
    if (w < 768 || box.width <= w * 0.7) right = Math.min(right, box.left - 6);
  }
  const chip = document.getElementById("radar-chip");
  if (chip && !chip.hidden) {
    const box = chip.getBoundingClientRect();
    right = Math.min(right, box.left - 6);
  }
  const transect = document.getElementById("transect-panel");
  if (transect && !transect.hidden && !transect.classList.contains("collapsed")) {
    const box = transect.getBoundingClientRect();
    bottom = Math.min(bottom, box.top - 6);
  }
  const transectChip = document.getElementById("transect-chip");
  if (transectChip && !transectChip.hidden) {
    const box = transectChip.getBoundingClientRect();
    bottom = Math.min(bottom, box.top - 6);
  }
  const libration = document.getElementById("libration-panel");
  if (libration && !libration.hidden) {
    const box = libration.getBoundingClientRect();
    if (box.left > w * 0.4) right = Math.min(right, box.left - 6);
  }
  const leftPanel = document.getElementById("panel-left");
  if (leftPanel && getComputedStyle(leftPanel).display !== "none") {
    const box = leftPanel.getBoundingClientRect();
    const mobileOverlay = w < 768;
    if (!mobileOverlay && box.width > 40 && box.height > 40) left = Math.max(left, box.right + 6);
  }
  const rightPanel = document.getElementById("panel-right");
  if (rightPanel && getComputedStyle(rightPanel).display !== "none") {
    const box = rightPanel.getBoundingClientRect();
    if (box.width > 40 && box.height > 40 && box.left > w * 0.4) right = Math.min(right, box.left - 6);
  }
  return { left, top, right, bottom };
}

function exaggerateRadarTrack(
  track: Array<{ lat: number; lon: number }>,
): Array<{ lat: number; lon: number }> {
  if (track.length < 2) return track;
  let lat0 = 0;
  let lon0 = 0;
  for (const pt of track) {
    lat0 += pt.lat;
    lon0 += pt.lon;
  }
  lat0 /= track.length;
  lon0 /= track.length;
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  let maxOff = 0;
  for (const pt of track) {
    maxOff = Math.max(maxOff, Math.hypot(pt.lat - lat0, (pt.lon - lon0) * cosLat));
  }
  const targetDeg = 3.4;
  const scale = maxOff > 1e-6 ? Math.max(1, targetDeg / maxOff) : 1;
  return track.map((pt) => ({
    lat: lat0 + (pt.lat - lat0) * scale,
    lon: lon0 + (pt.lon - lon0) * scale,
  }));
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function interpolateCraft(craft: CraftEphem, unix: number): { x: number; y: number; z: number } | null {
  if (unix < craft.tStart || unix > craft.tEnd || craft.samples.length < 2) return null;
  const f = (unix - craft.tStart) / craft.stepS;
  const i = Math.min(craft.samples.length - 2, Math.max(0, Math.floor(f)));
  const u = Math.min(1, Math.max(0, f - i));
  const at = (k: number) => craft.samples[Math.min(craft.samples.length - 1, Math.max(0, k))];
  const p0 = at(i - 1);
  const p1 = at(i);
  const p2 = at(i + 1);
  const p3 = at(i + 2);
  return {
    x: catmull(p0.x, p1.x, p2.x, p3.x, u),
    y: catmull(p0.y, p1.y, p2.y, p3.y, u),
    z: catmull(p0.z, p1.z, p2.z, p3.z, u),
  };
}
