// OpenEditroom Multi-Track Compositor Compute Shader (WGSL)
// Single source of truth for Windows (DX12/Vulkan), macOS (Metal), Linux (Vulkan):
// aspect-fit + ClipTransform (scale/x/y) + 32^3 3D LUT + Wipe + Fade/Dissolve + SourceOver.

struct LayerUniforms {
    scale_x : f32,
    scale_y : f32,
    offset_x : f32,
    offset_y : f32,
    opacity : f32,
    wipe_progress : f32, // [0, 1]; wipe_mode == 1 clips x > wipe_progress
    wipe_mode : u32,     // 0 = none, 1 = left-to-right smoothstep reveal
    is_solid : u32,      // 1 = use solid_rgba instead of sampling src_tex
    solid_r : f32,
    solid_g : f32,
    solid_b : f32,
    solid_a : f32,
};

@group(0) @binding(0) var base_tex : texture_2d<f32>;
@group(0) @binding(1) var src_tex : texture_2d<f32>;
@group(0) @binding(2) var lut_tex : texture_3d<f32>;
@group(0) @binding(3) var lin_sampler : sampler;
@group(0) @binding(4) var dst_tex : texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(5) var<uniform> u : LayerUniforms;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(base_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) {
        return;
    }

    let base_px = textureLoad(base_tex, vec2<i32>(gid.xy), 0);
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dims);

    // Wipe transition test (left-to-right reveal with smoothstep progress already applied on CPU).
    if (u.wipe_mode == 1u && uv.x > u.wipe_progress) {
        textureStore(dst_tex, vec2<i32>(gid.xy), base_px);
        return;
    }

    // Inverse transform from canvas UV [0,1] into source UV [0,1] around center (0.5, 0.5).
    let centered = uv - vec2<f32>(0.5 + u.offset_x, 0.5 + u.offset_y);
    let src_uv = vec2<f32>(centered.x / max(u.scale_x, 1e-5), centered.y / max(u.scale_y, 1e-5)) + vec2<f32>(0.5);

    if (src_uv.x < 0.0 || src_uv.x > 1.0 || src_uv.y < 0.0 || src_uv.y > 1.0) {
        textureStore(dst_tex, vec2<i32>(gid.xy), base_px);
        return;
    }

    var layer_px : vec4<f32>;
    if (u.is_solid == 1u) {
        layer_px = vec4<f32>(u.solid_r, u.solid_g, u.solid_b, u.solid_a);
    } else {
        layer_px = textureSampleLevel(src_tex, lin_sampler, src_uv, 0.0);
    }

    // Apply 32x32x32 3D LUT with half-texel center alignment.
    let lut_n = 32.0;
    let l_scale = (lut_n - 1.0) / lut_n;
    let l_off = 0.5 / lut_n;
    let lut_uvw = clamp(layer_px.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * l_scale + vec3<f32>(l_off);
    let graded = textureSampleLevel(lut_tex, lin_sampler, lut_uvw, 0.0).rgb;

    let alpha = clamp(layer_px.a * u.opacity, 0.0, 1.0);
    let out_rgb = graded * alpha + base_px.rgb * (1.0 - alpha);
    let out_a = alpha + base_px.a * (1.0 - alpha);

    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(out_rgb, out_a));
}
