import {Matrix3, Matrix4, PerspectiveCamera} from 'three';

/** Matrix entries in row-major order, as stored in the scene JSON. */
export type CaptureMatrix = readonly [number, number, number, number, number, number, number, number, number];
export type CaptureIntrinsics = CaptureMatrix;

export type CaptureImageTransforms = {
  direction: 'reconstruction_to_source';
  reconstruction_size: readonly [number, number];
  source_size: readonly [number, number];
  homographies: readonly CaptureMatrix[];
};

function isSize(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    value.every(entry => Number.isInteger(entry) && entry > 0);
}

function isMatrix(value: unknown): value is CaptureMatrix {
  return Array.isArray(value) && value.length === 9 &&
    value.every(entry => typeof entry === 'number' && Number.isFinite(entry));
}

function determinant(matrix: CaptureMatrix): number {
  return matrix[0] * (matrix[4] * matrix[8] - matrix[5] * matrix[7]) -
    matrix[1] * (matrix[3] * matrix[8] - matrix[5] * matrix[6]) +
    matrix[2] * (matrix[3] * matrix[7] - matrix[4] * matrix[6]);
}

function isHomography(value: unknown, size: readonly [number, number]): value is CaptureMatrix {
  if (!isMatrix(value) || !Number.isFinite(determinant(value)) || determinant(value) === 0) return false;
  const [width, height] = size;
  const centerW = value[6] * width / 2 + value[7] * height / 2 + value[8];
  if (!Number.isFinite(centerW) || centerW === 0) return false;
  // A horizon through the recorded image cannot define a single camera frustum.
  return [[0, 0], [width, 0], [0, height], [width, height]].every(([x, y]) => {
    const w = (value[6] * x + value[7] * y + value[8]) / centerW;
    return Number.isFinite(w) && w > 0;
  });
}

function isIntrinsic(value: unknown): value is CaptureIntrinsics {
  return isMatrix(value) && value[6] === 0 && value[7] === 0 && value[8] !== 0 &&
    value[0] / value[8] > 0 && value[4] / value[8] > 0 &&
    Number.isFinite(determinant(value)) && determinant(value) !== 0;
}

/** Validate optional native.capture_image_transforms once when loading a scene. */
export function validateCaptureImageTransforms(value: unknown, frames: number): CaptureImageTransforms | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object') throw Error('Invalid capture image transforms');
  const meta = value as Partial<CaptureImageTransforms>;
  if (meta.direction !== 'reconstruction_to_source' ||
      !isSize(meta.reconstruction_size) || !isSize(meta.source_size) ||
      !Number.isInteger(frames) || frames < 1 || !Array.isArray(meta.homographies) ||
      meta.homographies.length !== frames ||
      !meta.homographies.every(matrix => isHomography(matrix, meta.reconstruction_size!))) {
    throw Error('Invalid capture image transforms');
  }
  return {
    direction: 'reconstruction_to_source',
    reconstruction_size: [...meta.reconstruction_size],
    source_size: [...meta.source_size],
    homographies: meta.homographies.map(matrix => [...matrix] as unknown as CaptureMatrix),
  };
}

/** K is in reconstruction pixels. Optical coordinates have X right, Y down, Z forward. */
export function validateCaptureIntrinsics(value: unknown): CaptureIntrinsics | undefined {
  if (value === undefined) return undefined;
  if (!isIntrinsic(value)) throw Error('Invalid capture intrinsics');
  return [...value] as unknown as CaptureIntrinsics;
}

/**
 * Apply K followed by the recorded image homography and an aspect-preserving cover crop.
 * The camera's world position and orientation are untouched, so ordinary orbit/walk
 * transforms continue to operate on the reconstructed world.
 *
 * A projective image warp changes clip W. Adding the same change to clip Z preserves
 * the original far plane and avoids clipping distant terrain under small perspective
 * terms. Its near plane changes slightly with the warp. Affine image transforms
 * preserve both original depth planes exactly. projectionMatrixInverse is updated
 * from the resulting full matrix, including its projective W terms.
 *
 * Returns false without changing the camera for missing or invalid inputs. Legacy
 * scenes can continue to use PerspectiveCamera.updateProjectionMatrix unchanged.
 */
export function updateCaptureProjection(
  camera: PerspectiveCamera,
  meta: CaptureImageTransforms | undefined,
  intrinsic: CaptureIntrinsics | undefined,
  index: number,
  viewportAspect: number,
  cropZoom = 1,
): boolean {
  if (!meta || meta.direction !== 'reconstruction_to_source' || !isIntrinsic(intrinsic) ||
      !isSize(meta.reconstruction_size) || !isSize(meta.source_size) ||
      !Array.isArray(meta.homographies) ||
      !Number.isInteger(index) || index < 0 || index >= meta.homographies.length ||
      !Number.isFinite(viewportAspect) || viewportAspect <= 0 ||
      !Number.isFinite(cropZoom) || cropZoom <= 0 ||
      !Number.isFinite(camera.near) || camera.near <= 0 ||
      (!(Number.isFinite(camera.far) || camera.far === Infinity)) || camera.far <= camera.near) return false;
  const homography = meta.homographies[index];
  if (!isHomography(homography, meta.reconstruction_size)) return false;

  const [width, height] = meta.reconstruction_size;
  const [sourceWidth, sourceHeight] = meta.source_size;
  const k = intrinsic.map(entry => entry / intrinsic[8]);
  const near = camera.near;
  const far = camera.far;
  const depthScale = far === Infinity ? -1 : -(far + near) / (far - near);
  const depthOffset = far === Infinity ? -2 * near : -2 * far * near / (far - near);
  // Convert the OpenCV optical axes to the camera's Three.js view axes.
  const calibrated = new Matrix4().set(
    2 * k[0] / width, -2 * k[1] / width, 1 - 2 * k[2] / width, 0,
    -2 * k[3] / height, 2 * k[4] / height, 2 * k[5] / height - 1, 0,
    0, 0, depthScale, depthOffset,
    0, 0, -1, 0,
  );

  const centerW = homography[6] * width / 2 + homography[7] * height / 2 + homography[8];
  const normalized = homography.map(entry => entry / centerW) as unknown as CaptureMatrix;
  const imageWarp = new Matrix3().set(...normalized);
  const pixelsFromNdc = new Matrix3().set(width / 2, 0, width / 2, 0, -height / 2, height / 2, 0, 0, 1);
  const ndcFromSource = new Matrix3().set(2 / sourceWidth, 0, -1, 0, -2 / sourceHeight, 1, 0, 0, 1);
  imageWarp.premultiply(ndcFromSource).multiply(pixelsFromNdc);
  const m = imageWarp.elements;
  const sourceAspect = sourceWidth / sourceHeight;
  const coverX = Math.max(1, sourceAspect / viewportAspect) * cropZoom;
  const coverY = Math.max(1, viewportAspect / sourceAspect) * cropZoom;
  const clipWarp = new Matrix4().set(
    coverX * m[0], coverX * m[3], 0, coverX * m[6],
    coverY * m[1], coverY * m[4], 0, coverY * m[7],
    m[2], m[5], 1, m[8] - 1,
    m[2], m[5], 0, m[8],
  );
  const projection = clipWarp.multiply(calibrated);
  // Spark identifies perspective projection by this exact matrix entry. Positive
  // homogeneous scaling preserves projected XY/Z and keeps clip-space inequalities.
  const homogeneousScale = -1 / projection.elements[11];
  if (!Number.isFinite(homogeneousScale) || homogeneousScale <= 0) return false;
  projection.multiplyScalar(homogeneousScale);
  projection.elements[11] = -1;
  const inverse = projection.clone().invert();
  if (!projection.elements.every(Number.isFinite) || !inverse.elements.every(Number.isFinite) ||
      projection.determinant() === 0) return false;
  camera.aspect = viewportAspect;
  camera.projectionMatrix.copy(projection);
  camera.projectionMatrixInverse.copy(inverse);
  return true;
}
