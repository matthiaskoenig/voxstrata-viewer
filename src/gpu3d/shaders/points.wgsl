// The points of the 3D view (points.ts): a disc `size` device px across facing the screen about
// each point (relative to the view's centre), in its colour (RGBA8 sRGB as the vertex format
// unpacks it) within a ring `ring` device px wide in that colour times `shade`, opaque, the ring's
// inner edge and the disc's outer edge smoothed over a pixel (the square about it drawn, what lies
// outside the disc dropped). One instance per point, a strip of 4 vertices; a point of a tree
// `mask` does not show (a bit per tree, `0xffffffff` every one) is dropped (outside the clip
// volume), one of no tree (`0xffffffff`) never.
//
// A terminal is a node of its tree, at the centre of the rounded ends of the tubes which meet there
// (`first`, `tubes`: each one's other end and radius): while the tubes are drawn (`lift`), its
// disc is drawn where its ray towards the eye leaves the last of them (`leaves`; they are convex
// and all hold the point), a little nearer still, so that its own tubes never hide it, whatever the
// zoom and the side it is seen from, and what lies in front of them does. Along the ray, so in the
// same place on the screen; at most half the way to the eye.
struct Frame {
  view_proj: mat4x4f,
  // the target in device px
  viewport: vec2f,
  // the diameter of a dot, device px
  size: f32,
  // 1: the tubes are drawn, the points lifted out of theirs; 0: not
  lift: f32,
  // the eye, relative to the view's centre
  eye: vec3f,
  // um per device px at 1 um from the eye
  spread: f32,
  // the ring's width, device px, and its colour's share of the point's
  ring: f32,
  shade: f32,
  // the trees shown, a bit per tree; 0xffffffff every one
  mask: u32,
}
@group(0) @binding(0) var<uniform> frame: Frame;
// the tubes of point k: `tubes[first[k]]` to `tubes[first[k + 1] - 1]`, relative to the centre
@group(0) @binding(1) var<storage, read> first: array<u32>;
@group(0) @binding(2) var<storage, read> tubes: array<vec4f>;

// How much of the radius of its widest tube a point is drawn nearer than where its ray leaves its
// tubes: so that it wins the depth test there whatever the rounding.
const MARGIN = 0.05;
// How much more, of the half diagonal of its square (um at its distance): the square is flat, at
// one depth, and the tube's surface beside its ray nearer where it slopes towards the eye; so that
// it shows whole over a surface which slopes up to 2 in 1 (63 degrees) under it.
const SLOPE = 2.0;

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) colour: vec4f,
  // the place in the square, -1 to 1 each way
  @location(1) corner: vec2f,
}

const EVERY_TREE = 0xffffffffu;

// Whether a point of the tree `tree` shows among the trees of `mask` (vessel-pass.ts `treeShown`).
fn shown(tree: u32, mask: u32) -> bool {
  return tree == EVERY_TREE || mask == EVERY_TREE || (tree < 32u && ((mask >> tree) & 1u) == 1u);
}

// How far the ray from `a` along the unit `d` goes before it leaves the tube of radius `r` from `a`
// to `b` with round ends (`a` the centre of one): its last way out of the sphere about `a`, the
// side of the cylinder (between the ends), or the sphere about `b`, the tube being convex.
fn leaves(a: vec3f, d: vec3f, b: vec3f, r: f32) -> f32 {
  var t = r;
  let ab = b - a;
  let len = length(ab);
  if (len > 0.0) {
    let along = dot(d, ab) / len;
    let across = sqrt(max(1.0 - along * along, 0.0));
    if (across > 0.0) {
      let side = r / across;
      let reach = side * along;
      if (reach >= 0.0 && reach <= len) {
        t = max(t, side);
      }
    }
    let h = dot(d, ab);
    let disc = h * h - (len * len - r * r);
    if (disc >= 0.0) {
      t = max(t, h + sqrt(disc));
    }
  }
  return t;
}

@vertex
fn vs(
  @builtin(vertex_index) v: u32,
  @builtin(instance_index) k: u32,
  @location(0) p: vec3f,
  @location(1) colour: vec4f,
  @location(2) tree: u32,
) -> Out {
  // the corner, -1 or 1 each way: (0, 0), (1, 0), (0, 1), (1, 1) of the strip
  let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
  var place = p;
  let to_eye = frame.eye - p;
  let away = length(to_eye);
  if (frame.lift > 0.0 && away > 0.0) {
    let d = to_eye / away;
    var out_at = 0.0;
    var widest = 0.0;
    for (var j = first[k]; j < first[k + 1u]; j++) {
      let tube = tubes[j];
      out_at = max(out_at, leaves(p, d, tube.xyz, tube.w));
      widest = max(widest, tube.w);
    }
    if (widest > 0.0) {
      let corner_um = 0.5 * sqrt(2.0) * frame.size * frame.spread * away;
      place = p + d * min(out_at + MARGIN * widest + SLOPE * corner_um, 0.5 * away);
    }
  }
  var out: Out;
  let clip = frame.view_proj * vec4f(place, 1.0);
  // half the side each way, in clip units at the point's w (2 clip units span the viewport)
  out.clip = vec4f(clip.xy + corner * frame.size / frame.viewport * clip.w, clip.zw);
  if (!shown(tree, frame.mask)) {
    out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
  }
  out.colour = colour;
  out.corner = corner;
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
  // device px in from the disc's edge
  let inside = (1.0 - length(in.corner)) * 0.5 * frame.size;
  // how much of the pixel the disc covers: none, dropped (nor its depth written)
  let cover = clamp(inside + 0.5, 0.0, 1.0);
  if (cover <= 0.0) {
    discard;
  }
  let fill = clamp(inside - frame.ring + 0.5, 0.0, 1.0);
  // premultiplied, as the pass blends
  return vec4f(mix(in.colour.rgb * frame.shade, in.colour.rgb, fill) * cover, cover);
}
