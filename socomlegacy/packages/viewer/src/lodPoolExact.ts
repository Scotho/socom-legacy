import type { BufferGeometry, Object3D } from 'three';
import type { Node, NodeBuilder } from 'three/webgpu';
import { Fn, attribute, cameraViewMatrix, mat3, normalLocal, positionLocal, referenceBuffer } from 'three/tsl';

/**
 * XBOX-PERF piece 2, the pool made exact (a browser adaptation behind the development switch; nothing the game computes
 * changes): a pooled vertex keeps its member's LOCAL position and carries its member's index; the pool's draw places it by
 * the member's own world matrix through the expressions three writes for an unpooled mesh, so the float32 rounding is
 * the unpooled draw's, operation for operation.
 *
 * The unpooled draw (three 0.186): the model-view matrix is made in the SHADER, in float32, as
 * `cameraViewMatrix.mul( modelWorldMatrix )` (`src/nodes/accessors/ModelNode.js` L142, taken by `modelViewMatrix` at L128-132
 * unless `builder.context.modelViewMatrix` is set), and the view position is `modelViewMatrix.mul( positionLocal ).xyz`
 * (`src/materials/nodes/NodeMaterial.js` L724 `setupPositionView`; the clip position, L736 `setupModelViewProjection`,
 * is `cameraProjectionMatrix.mul( positionView )`). `modelWorldMatrix` is the mesh's `matrixWorld`, uploaded as float32
 * (`Object3DNode.js` L109-111). `positionWorld` is `modelWorldMatrix.mul( positionLocal ).xyz` (`Position.js` L64), the
 * normal's `modelNormalMatrix.mul( normalLocal )` (`Normal.js` L195; the matrix `ModelNode.js` L113 is
 * `getNormalMatrix( object.matrixWorld )` on the CPU, in double, uploaded as float32). Fog (`./fog`) and the mip choice
 * (`./world` `gsTexel`) read `positionView.z`, so they follow from the first.
 *
 * What the pool does, by the hook each quantity has (`./worldInstancing` `WorldMeshMaterial`):
 * - view position: `builder.context.modelViewMatrix` (`ModelNode.js` L130, read by every `modelViewMatrix`) is set to
 *   `cameraViewMatrix.mul( W[member] )` -- the same node shape as `mediumpModelViewMatrix`, the member's matrix where the
 *   mesh's was; and `setupPositionView` (`NodeMaterial.js` L724, overridden) multiplies it by the RAW attribute
 *   (`positionGeometry`), the member's own float32 position, so the product is `(V * W) * p`, never `V * (W * p)`
 *   (which is what `Instance.js` L206-207 and `BatchNode.js` make: they apply the matrix to `positionLocal` first).
 * - world position: no hook exists (`positionWorld` reads the global `modelWorldMatrix` node), so `setupPosition`
 *   (`NodeMaterial.js` L766-812, overridden, as `./worldInstancing` already does) assigns `positionLocal` the value
 *   `W[member].mul( positionLocal ).xyz` and the pool's mesh stands at the identity: `positionWorld` is then the identity
 *   times `W * p`, which is `W * p` to the bit (a product by 1 and 0, sums with zeros: exact in float32).
 * - normal: `normalLocal` is assigned `mat3( N[member] ).mul( normalLocal )` (the way `Instance.js` L235-240 assigns it)
 *   and the mesh's own normal matrix is the identity's: the normal the unpooled draw reads, bit for bit, again through an
 *   exact identity product.
 * - the matrices: a uniform buffer of mat4 read by the vertex's index, the node `./worldInstancing` already uses for the
 *   instanced props (`referenceBuffer`, one node a size so the programs are shared), `W` the float32 of the member's
 *   `matrixWorld` (the very sixteen floats three uploads), `N` the float32 of its `getNormalMatrix( matrixWorld )` in the
 *   upper 3x3 of a mat4. The limit: a uniform block is at least 16384 bytes in WebGL2 (`MAX_UNIFORM_BLOCK_SIZE`,
 *   `WebGLCapabilities.js` L75-83) and 65536 in WebGPU's default (`maxUniformBufferBindingSize`,
 *   `WebGPUCapabilities.js` L40-42), so 256 members of 64 bytes fit everywhere (`LOD_POOL_CAP`); a longer run of
 *   members is cut into pools of at most that. The census's largest pool is 169. A texture would lift the cap at the
 *   price of a vertex fetch and an unproven per-object texture binding; the buffer is the path already run on a GPU.
 */
export const LOD_POOL_MEMBER = 'poolMember';
/** Members one exact pool holds: 256 mat4 are 16384 bytes, the WebGL2 minimum of a uniform block. */
export const LOD_POOL_CAP = 256;
/** The size class of a pool of `n` members: the buffer's declared count (a power of two, at least 8), one program a class. */
export const lodPoolBucket = (n: number): number => Math.max(8, 2 ** Math.ceil(Math.log2(Math.max(n, 1))));

/** What an exact pool's mesh carries for its material: its members' matrices, and their normal matrices when it has normals. */
export interface PoolArrays { poolMatrices?: Float32Array; poolNormals?: Float32Array }

type MatrixBuffer = ReturnType<typeof referenceBuffer<'mat4', null>>;
const bufferNodes = new Map<string, MatrixBuffer>();
const bufferFor = (property: 'poolMatrices' | 'poolNormals', bucket: number): MatrixBuffer => {
  const id = `${property}:${bucket}`;
  let buffer = bufferNodes.get(id);
  if (!buffer) { buffer = referenceBuffer(property, 'mat4', bucket, null); bufferNodes.set(id, buffer); }
  return buffer;
};

/** What of `NodeBuilder` the choice reads. */
interface BuilderReads { object: (Object3D & PoolArrays) | null; geometry: BufferGeometry; hasGeometryAttribute(name: string): boolean }

/** The element of a matrix buffer the vertex's own member index names. */
const memberElement = (buffer: MatrixBuffer): Node<'mat4'> =>
  (buffer as unknown as { element(i: Node): Node<'mat4'> }).element(attribute(LOD_POOL_MEMBER, 'float').toInt());

export interface PoolGraph { world: Node<'mat4'>; normal: Node<'mat4'> | null }

/** The pool's nodes for the draw `nodeBuilder` builds, or null: any other draw. */
export function poolGraph(nodeBuilder: NodeBuilder): PoolGraph | null {
  const builder = nodeBuilder as unknown as BuilderReads;
  const object = builder.object;
  if (!object || !object.poolMatrices || !builder.hasGeometryAttribute(LOD_POOL_MEMBER)) return null;
  const bucket = object.poolMatrices.length / 16;
  const normal = object.poolNormals && builder.hasGeometryAttribute('normal') ? memberElement(bufferFor('poolNormals', bucket)) : null;
  return { world: memberElement(bufferFor('poolMatrices', bucket)), normal };
}

/** `cameraViewMatrix * W[member]`: `mediumpModelViewMatrix`'s expression (`ModelNode.js` L142) over the member's matrix. */
export const poolModelView = (graph: PoolGraph): Node<'mat4'> => (cameraViewMatrix as unknown as Node<'mat4'>).mul(graph.world) as unknown as Node<'mat4'>;

/** The world-space local position (`W * p`) and normal (`N * n`) the pool hands the rest of the graph. */
export const poolPlace = Fn(([graph]: [PoolGraph]) => {
  positionLocal.assign(graph.world.mul(positionLocal).xyz);
  if (graph.normal) normalLocal.assign(mat3(graph.normal).mul(normalLocal));
}, 'void');

/** The release of the references the shared buffers hold (a disposed world's pool meshes). */
export function releasePoolBuffers(): void {
  for (const buffer of bufferNodes.values()) buffer.reference = null;
}
