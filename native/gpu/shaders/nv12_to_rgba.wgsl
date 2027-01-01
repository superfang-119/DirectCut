// DirectCut GPU NV12 (4:2:0) -> RGBA8Unorm Compute Shader
// Eliminates CPU YUV->RGBA conversion & cuts PCIe upload bandwidth by 62.5% on 4K export.

struct Nv12DecodeUniforms {
    width: u32,
    height: u32,
    _pad0: u32,
    _pad1: u32,
    y_mul: f32,
    y_off: f32,
    rv: f32,
    gu: f32,
    gv: f32,
    bu: f32,
    _pad2: f32,
    _pad3: f32,
};

@group(0) @binding(0) var y_tex: texture_2d<f32>;
@group(0) @binding(1) var uv_tex: texture_2d<f32>;
@group(0) @binding(2) var dst_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<uniform> u: Nv12DecodeUniforms;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= u.width || gid.y >= u.height) {
        return;
    }
    let y_raw = textureLoad(y_tex, vec2<i32>(i32(gid.x), i32(gid.y)), 0).r;
    let uv_raw = textureLoad(uv_tex, vec2<i32>(i32(gid.x >> 1u), i32(gid.y >> 1u)), 0).rg;

    let yv = (y_raw - u.y_off) * u.y_mul;
    let cb = uv_raw.x - (128.0 / 255.0);
    let cr = uv_raw.y - (128.0 / 255.0);

    let r = clamp(yv + u.rv * cr, 0.0, 1.0);
    let g = clamp(yv + u.gu * cb + u.gv * cr, 0.0, 1.0);
    let b = clamp(yv + u.bu * cb, 0.0, 1.0);

    textureStore(dst_tex, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(r, g, b, 1.0));
}
