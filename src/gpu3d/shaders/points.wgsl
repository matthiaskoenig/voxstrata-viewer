// The points of the 3D view (points.ts): a square of `size` device px facing the screen about each
// point (relative to the view's centre), at the point's own depth, in its colour (RGBA8 sRGB as
// the vertex format unpacks it), opaque. One instance per point, a strip of 4 vertices.
struct Frame {
  view_proj: mat4x4f,
  // the target in device px
  viewport: vec2f,
  // the side of a dot, device px
  size: f32,
}
@group(0) @binding(0) var<uniform> frame: Frame;

struct Out {
  @builtin(position) clip: vec4f,
  @location(0) colour: vec4f,
}

@vertex
fn vs(@builtin(vertex_index) v: u32, @location(0) p: vec3f, @location(1) colour: vec4f) -> Out {
  // the corner, -1 or 1 each way: (0, 0), (1, 0), (0, 1), (1, 1) of the strip
  let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2.0 - 1.0;
  var out: Out;
  let clip = frame.view_proj * vec4f(p, 1.0);
  // half the side each way, in clip units at the point's w (2 clip units span the viewport)
  out.clip = vec4f(clip.xy + corner * frame.size / frame.viewport * clip.w, clip.zw);
  out.colour = colour;
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
  return vec4f(in.colour.rgb, 1.0);
}
