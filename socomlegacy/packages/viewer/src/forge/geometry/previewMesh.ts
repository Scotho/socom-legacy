import {
  Box3, BufferGeometry, DataTexture, DoubleSide, Float32BufferAttribute, FrontSide, Group, Mesh, MeshBasicMaterial,
  RepeatWrapping, RGBAFormat, Vector3, type Texture,
} from 'three';
import { facePoints, liveFaces, polygonNormal, triangulate, type EditMesh } from './editMesh';

/**
 * A Geometry asset drawn on its own (the owner, 2026-11-27: Geometry tiles' previews and their drag; a browser
 * adaptation, no original): its faces cut into triangles for the draw alone (`triangulate`, as the compile cuts them),
 * one draw a style slot with its texture, its corners' colours, a light from above-front folded into them (an
 * unlit draw of untextured faces reads as one flat shape; FORGE_GEOMETRY_PREVIEW_LIGHT_ADAPTATION -- the asset's picture
 * only, never the map's draw). Its origin the foot's centre (where `GeometryEditor.placeAsset` puts the point it is given).
 */

/** The light the preview's faces are shaded by (a direction, toward it) and how much of it is fixed (FORGE_GEOMETRY_PREVIEW_LIGHT_ADAPTATION). */
const LIGHT = new Vector3(0.45, 1, 0.6).normalize();
const AMBIENT = 0.55;
/**
 * A disc map's corner colours are its baked light before the map's lighting and brighten (`../../world` `applyLighting`,
 * the `1 + FIX/128` pass): drawn raw they read near black. The preview scales them so the brighter corners reach full
 * strength -- this share of corners at or under 1.0 -- by at most `PREVIEW_COLOUR_GAIN_MAX`, keeping their light and dark
 * (FORGE_GEOMETRY_PREVIEW_LIGHT_ADAPTATION, the picture's alone). A model's own colours (1.0 already) are left as they are.
 */
const PREVIEW_COLOUR_PERCENTILE = 0.9;
const PREVIEW_COLOUR_GAIN_MAX = 4;

export interface PreviewImage { width: number; height: number; data: ArrayLike<number> }

export interface GeometryPreview {
  /** The asset's draw, its origin the foot's centre. */
  object: Group;
  /** Its bounds about that origin. */
  bounds: Box3;
  dispose(): void;
}

export function geometryPreview(mesh: EditMesh, textureOf: (name: string) => PreviewImage | null): GeometryPreview {
  const faces = liveFaces(mesh);
  const box = new Box3();
  for (const f of faces) for (const p of facePoints(mesh, f)) box.expandByPoint(new Vector3(p[0], p[1], p[2]));
  const foot = box.isEmpty() ? new Vector3() : new Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
  const object = new Group();
  const owned: { dispose(): void }[] = [];
  const textures = new Map<string, Texture | null>();
  const textureFor = (name: string | null): Texture | null => {
    if (!name) return null;
    if (textures.has(name)) return textures.get(name)!;
    const img = textureOf(name);
    let t: DataTexture | null = null;
    if (img && img.width > 0 && img.height > 0) {
      // Row 0 is V = 0 (the image's foot), as the world's texture tables hold it: no flip.
      t = new DataTexture(new Uint8Array(img.data as ArrayLike<number>), img.width, img.height, RGBAFormat);
      t.wrapS = t.wrapT = RepeatWrapping;
      // No colour space (left raw): the preview renderer writes raw values, as the world draws (`../../renderer` LinearSRGBColorSpace).
      t.needsUpdate = true;
      owned.push(t);
    }
    textures.set(name, t);
    return t;
  };
  // The colour gain (`PREVIEW_COLOUR_PERCENTILE`): over the corners the live faces use.
  const levels: number[] = [];
  for (const f of faces) for (const c of mesh.faces[f]!.corners) levels.push(Math.max(mesh.cColor[c * 4]!, mesh.cColor[c * 4 + 1]!, mesh.cColor[c * 4 + 2]!));
  levels.sort((a, b) => a - b);
  const level = levels.length ? levels[Math.min(levels.length - 1, Math.floor(levels.length * PREVIEW_COLOUR_PERCENTILE))]! : 1;
  const gain = level > 0 && level < 1 ? Math.min(1 / level, PREVIEW_COLOUR_GAIN_MAX) : 1;
  mesh.styles.forEach((slot, s) => {
    const pos: number[] = [], uv: number[] = [], col: number[] = [];
    for (const f of faces) {
      const face = mesh.faces[f]!;
      if (face.style !== s) continue;
      const pts = facePoints(mesh, f);
      const n = polygonNormal(pts);
      const shade = AMBIENT + (1 - AMBIENT) * Math.max(0, n[0] * LIGHT.x + n[1] * LIGHT.y + n[2] * LIGHT.z);
      for (const tri of triangulate(pts)) for (const k of tri) {
        const c = face.corners[k]!;
        const p = pts[k]!;
        pos.push(p[0] - foot.x, p[1] - foot.y, p[2] - foot.z);
        uv.push(mesh.cUv[c * 2]!, mesh.cUv[c * 2 + 1]!);
        for (let r = 0; r < 3; r++) col.push(Math.min(1, mesh.cColor[c * 4 + r]! * gain * shade));
      }
    }
    if (!pos.length) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    const map = textureFor(slot.style.textureName ?? null);
    // No fog (the owner, 2026-11-27): the asset's own picture, never the scene's air -- the drag's ghost stands in it.
    const m = new MeshBasicMaterial({ map, vertexColors: true, side: slot.style.cull === false ? DoubleSide : FrontSide, alphaTest: map ? 0.5 : 0, transparent: false, fog: false });
    owned.push(g, m);
    object.add(new Mesh(g, m));
  });
  const bounds = box.isEmpty() ? new Box3(new Vector3(), new Vector3()) : box.clone().translate(foot.clone().negate());
  return { object, bounds, dispose: () => { for (const o of owned) o.dispose(); object.clear(); } };
}
