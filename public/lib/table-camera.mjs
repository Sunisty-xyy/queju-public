import { TABLE_GEOMETRY } from './table-geometry.mjs';

const TAU = Math.PI * 2;

function radians(value) {
  return Number(value) * Math.PI / 180;
}

function normalize(vector) {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return vector.map((value) => value / length);
}

function cross(left, right) {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function dot(left, right) {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function multiply(left, right) {
  const output = Array.from({ length: 4 }, () => Array(4).fill(0));
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      for (let index = 0; index < 4; index += 1) {
        output[row][column] += left[row][index] * right[index][column];
      }
    }
  }
  return output;
}

function transform(matrix, point) {
  const vector = [point[0], point[1], point[2], point[3]];
  const result = matrix.map((row) => dot4(row, vector));
  const divisor = Math.abs(result[3]) < 1e-9 ? 1 : result[3];
  return result.map((value) => value / divisor);
}

function dot4(left, right) {
  return left[0] * right[0]
    + left[1] * right[1]
    + left[2] * right[2]
    + left[3] * right[3];
}

/**
 * Projects the fixed 1000 x 1000 tabletop world through the same camera values
 * used by the tuned four-bot scene. CSS matrix3d consumes the returned
 * column-major matrix, so the DOM table, hand rigs, river slots and WebGL tile
 * layer all share one projection instead of applying a second viewport fit.
 */
export function tableCameraProjection(options = {}) {
  const width = Math.max(1, Number(options.viewportWidth) || 1);
  const height = Math.max(1, Number(options.viewportHeight) || 1);
  const azimuth = radians(options.azimuthDegrees || 0);
  const elevation = radians(
    Number.isFinite(Number(options.pitchDegrees))
      ? Number(options.pitchDegrees)
      : TABLE_GEOMETRY.pitchDegrees,
  );
  const distance = Math.max(.5,
    Number(options.cameraDistance) || TABLE_GEOMETRY.cameraDistance,
  );
  const screenLeft = Number(options.screenLeft) || 0;
  const screenUp = Number.isFinite(Number(options.screenUp))
    ? Number(options.screenUp)
    : TABLE_GEOMETRY.screenUp;
  const verticalFov = radians(
    Number(options.verticalFovDegrees) || TABLE_GEOMETRY.verticalFovDegrees,
  );
  const near = Math.max(.001, Number(options.near) || .03);
  const far = Math.max(near + 1, Number(options.far) || 30);

  const target = [
    screenLeft,
    TABLE_GEOMETRY.cameraTargetHeight - screenUp,
    0,
  ];
  const horizontal = Math.cos(elevation) * distance;
  const position = [
    Math.sin(azimuth) * horizontal,
    Math.sin(elevation) * distance + TABLE_GEOMETRY.cameraHeightBias,
    Math.cos(azimuth) * horizontal,
  ];

  const zAxis = normalize([
    position[0] - target[0],
    position[1] - target[1],
    position[2] - target[2],
  ]);
  const xAxis = normalize(cross([0, 1, 0], zAxis));
  const yAxis = cross(zAxis, xAxis);
  const view = [
    [xAxis[0], xAxis[1], xAxis[2], -dot(xAxis, position)],
    [yAxis[0], yAxis[1], yAxis[2], -dot(yAxis, position)],
    [zAxis[0], zAxis[1], zAxis[2], -dot(zAxis, position)],
    [0, 0, 0, 1],
  ];

  const focal = 1 / Math.tan(verticalFov / 2);
  const aspect = width / height;
  const projection = [
    [focal / aspect, 0, 0, 0],
    [0, focal, 0, 0],
    [
      0,
      0,
      (far + near) / (near - far),
      (2 * far * near) / (near - far),
    ],
    [0, 0, -1, 0],
  ];

  // The table artwork and all physical mounts use pixels in the same
  // 1000 x 1000 world. Keep the square artwork centred on the table origin.
  const half = TABLE_GEOMETRY.physicalTableSize / 2;
  const worldScale = TABLE_GEOMETRY.physicalTableSize / TABLE_GEOMETRY.worldSize;
  const localToWorld = [
    [worldScale, 0, 0, -half],
    [0, 0, 0, 0],
    [0, worldScale, 0, -half],
    [0, 0, 0, 1],
  ];
  const clip = multiply(multiply(projection, view), localToWorld);

  // CSS divides x/y by the fourth component. Scale clip x/y into pixels before
  // that division so the matrix returns absolute stage coordinates.
  const screen = [
    [width / 2, 0, 0, width / 2],
    [-0, -height / 2, 0, height / 2],
    [0, 0, 0, 0],
    [0, 0, 0, 1],
  ];
  const matrix = multiply(screen, clip);
  const centerDenominator = matrix[3][1] * (TABLE_GEOMETRY.worldSize / 2)
    + matrix[3][3];
  const horizontalScale = matrix[0][0] / centerDenominator;
  const verticalScale = matrix[1][1] / centerDenominator;
  const perspectiveCoefficient = -matrix[3][1] / centerDenominator;
  const scaleY = verticalScale / Math.cos(elevation);
  const perspective = perspectiveCoefficient > 1e-9
    ? Math.abs(scaleY * Math.sin(elevation) / perspectiveCoefficient)
    : 1000;
  const anchorY = (
    matrix[1][1] * (TABLE_GEOMETRY.worldSize / 2) + matrix[1][3]
  ) / centerDenominator;
  const columnMajor = [];
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      const value = Math.abs(matrix[row][column]) < 1e-12 ? 0 : matrix[row][column];
      columnMajor.push(Number(value.toFixed(8)));
    }
  }

  return {
    matrix,
    css: `matrix3d(${columnMajor.join(',')})`,
    css3d: {
      perspective,
      perspectiveOriginY: 0,
      cameraScaleX: horizontalScale,
      cameraScaleY: scaleY,
      cameraAnchorY: anchorY,
    },
    corners: [
      transform(matrix, [0, 0, 0, 1]),
      transform(matrix, [TABLE_GEOMETRY.worldSize, 0, 0, 1]),
      transform(matrix, [TABLE_GEOMETRY.worldSize, TABLE_GEOMETRY.worldSize, 0, 1]),
      transform(matrix, [0, TABLE_GEOMETRY.worldSize, 0, 1]),
    ].map(([x, y]) => ({ x, y })),
  };
}

export function normalizeCameraAzimuth(value) {
  const angle = Number(value) || 0;
  const wrapped = ((angle % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

export function cameraOrbitRadians(value) {
  return normalizeCameraAzimuth(value) * TAU / 360;
}
