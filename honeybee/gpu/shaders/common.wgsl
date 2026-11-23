
const WORKGROUP_SIZE: u32 = 256u;

const SLOT_ROWS: u32 = 0u;          // N, the active rows (host write)
const SLOT_KEPT: u32 = 1u;          // K, the kept rows of the prefilter (P1)
const SLOT_PAIRS: u32 = 2u;         // pair count, clamped to the capacity (P5)
const SLOT_PAIRS_RAW: u32 = 3u;     // pair count before the clamp (P5)
const SLOT_SORT_GROUPS: u32 = 4u;   // ceil(pairs / 256), sort workgroups
const SLOT_SORT_COUNTS: u32 = 5u;   // 16 * sort workgroups, digit counts
const SLOT_FACE_ROWS: u32 = 6u;     // rows of the face-factor pass (P2)
const SLOT_PLAN_BASE: u32 = 16u;

fn linear_group(wid: vec3u, nwg: vec3u) -> u32 {
  return wid.x + wid.y * nwg.x;
}


fn two_sum(a: f32, b: f32) -> vec2f {
  let s = a + b;
  let bb = s - a;
  let e = (a - (s - bb)) + (b - bb);
  return vec2f(s, e);
}

fn split_f32(a: f32) -> vec2f {
  let t = 4097.0 * a;
  let hi = t - (t - a);
  return vec2f(hi, a - hi);
}

fn two_product(a: f32, b: f32) -> vec2f {
  let p = a * b;
  let sa = split_f32(a);
  let sb = split_f32(b);
  let e = ((sa.x * sb.x - p) + sa.x * sb.y + sa.y * sb.x) + sa.y * sb.y;
  return vec2f(p, e);
}

fn add_round_odd(a: f32, b: f32) -> f32 {
  let r = two_sum(a, b);
  var bits = bitcast<u32>(r.x);
  if (r.y != 0.0 && (bits & 1u) == 0u) {
    if ((r.y > 0.0) == (r.x > 0.0)) {
      bits = bits + 1u;
    } else {
      bits = bits - 1u;
    }
  }
  return bitcast<f32>(bits);
}

fn fma_exact(a: f32, b: f32, c: f32) -> f32 {
  let p = two_product(a, b);
  let t = two_sum(c, p.y);
  let v = two_sum(p.x, t.x);
  let z = add_round_odd(t.y, v.y);
  return v.x + z;
}

fn is_nan(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7fffffffu) > 0x7f800000u;
}

fn is_finite(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7f800000u) != 0x7f800000u;
}

fn fmaxf(a: f32, b: f32) -> f32 {
  if (is_nan(a)) { return b; }
  if (is_nan(b)) { return a; }
  return max(a, b);
}

fn fminf(a: f32, b: f32) -> f32 {
  if (is_nan(a)) { return b; }
  if (is_nan(b)) { return a; }
  return min(a, b);
}

fn sign_bit(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x80000000u) != 0u;
}

struct Camera {
  view: array<vec4f, 4>,
  proj: array<vec4f, 4>,
  campos: vec4f,
  background: vec4f,
  width: u32,
  height: u32,
  tiles_x: u32,
  tiles_y: u32,
  w_aa: f32,                // AA_2D_PX as float32
  beta: f32,                // w_aa * w_aa in float32 (the CUDA pixel filter)
  pad_x: f32,               // 1 + 2 pixel_pad / width (prefilter)
  pad_y: f32,               // 1 + 2 pixel_pad / height (prefilter)
  support_scale: f32,       // VISIBILITY_PREFILTER_SCALE
  face_pixel_variance: f32, // float32(AA_2D_PX * AA_2D_PX) of the torch face factor
  half_width: f32,          // float32(0.5 * width) of the torch face factor
  half_height: f32,         // float32(0.5 * height) of the torch face factor
  rows: u32,                // N
  capacity: u32,            // pair capacity
  diag: u32,                // 1: P2 and P4 also fill the diagnostic rows
  pad0: u32,
};

