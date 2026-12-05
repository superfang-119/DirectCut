// OpenEditroom Cross-Platform Color Grade 32^3 3D LUT Compute Shader (WGSL)
// Single source of truth for Windows (DX12/Vulkan), macOS (Metal), Linux (Vulkan),
// Preview, Export, and Headless --selftest pixel-truth verification.

@group(0) @binding(0) var src_tex : texture_2d<f32>;
@group(0) @binding(1) var lut_tex : texture_3d<f32>;
@group(0) @binding(2) var lut_sampler : sampler;
@group(0) @binding(3) var dst_tex : texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(src_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) {
        return;
    }

    let px = textureLoad(src_tex, vec2<i32>(gid.xy), 0);

    // Map [0, 1] onto texel centers of a 32x32x32 3D LUT to avoid half-texel edge drift.
    let lut_size = 32.0;
    let scale = (lut_size - 1.0) / lut_size;
    let offset = 0.5 / lut_size;
    let uvw = clamp(px.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * scale + vec3<f32>(offset);

    let graded = textureSampleLevel(lut_tex, lut_sampler, uvw, 0.0);
    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(graded.rgb, px.a));
}
