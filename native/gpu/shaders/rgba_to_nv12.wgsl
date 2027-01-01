// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

// DirectCut Cross-Platform GPU RGBA8 -> NV12 (4:2:0) Compute Shader (WGSL)
// Eliminates CPU sws_scale(RGBA->YUV420P) and reduces PCIe readback bandwidth by 62.5%
// (1.5 B/px NV12 vs 4.0 B/px RGBA8) for 8-bit SDR hardware encoding (NVENC / QSV / AMF).
// Each invocation processes one 4x2 pixel tile and writes aligned u32 words (zero atomics).

struct Nv12Params {
    width : u32,
    height : u32,
    y_stride_u32 : u32,   // align_up(width, 4) / 4
    uv_offset_u32 : u32,  // y_stride_u32 * height
    // Y = y_r*R + y_g*G + y_b*B + y_off  (in [0..255] output scale)
    y_r : f32,
    y_g : f32,
    y_b : f32,
    y_off : f32,
    // U = u_r*R + u_g*G + u_b*B + 128.0
    u_r : f32,
    u_g : f32,
    u_b : f32,
    _pad0 : f32,
    // V = v_r*R + v_g*G + v_b*B + 128.0
    v_r : f32,
    v_g : f32,
    v_b : f32,
    _pad1 : f32,
};

@group(0) @binding(0) var src_rgba : texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> dst_nv12 : array<u32>;
@group(0) @binding(2) var<uniform> params : Nv12Params;

fn to_u8(v : f32) -> u32 {
    return u32(clamp(floor(v + 0.5), 0.0, 255.0));
}

fn load_rgb(x : u32, y : u32) -> vec3<f32> {
    let cx = min(x, params.width - 1u);
    let cy = min(y, params.height - 1u);
    return textureLoad(src_rgba, vec2<i32>(i32(cx), i32(cy)), 0).rgb;
}

fn rgb_to_y(rgb : vec3<f32>) -> u32 {
    return to_u8(rgb.r * params.y_r + rgb.g * params.y_g + rgb.b * params.y_b + params.y_off);
}

fn rgb_to_u(rgb : vec3<f32>) -> u32 {
    return to_u8(rgb.r * params.u_r + rgb.g * params.u_g + rgb.b * params.u_b + 128.0);
}

fn rgb_to_v(rgb : vec3<f32>) -> u32 {
    return to_u8(rgb.r * params.v_r + rgb.g * params.v_g + rgb.b * params.v_b + 128.0);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let x4 = gid.x;
    let y2 = gid.y;
    if (x4 >= params.y_stride_u32 || (y2 * 2u) >= params.height) {
        return;
    }

    let bx = x4 * 4u;
    let by = y2 * 2u;

    let p00 = load_rgb(bx + 0u, by + 0u);
    let p10 = load_rgb(bx + 1u, by + 0u);
    let p20 = load_rgb(bx + 2u, by + 0u);
    let p30 = load_rgb(bx + 3u, by + 0u);

    let p01 = load_rgb(bx + 0u, by + 1u);
    let p11 = load_rgb(bx + 1u, by + 1u);
    let p21 = load_rgb(bx + 2u, by + 1u);
    let p31 = load_rgb(bx + 3u, by + 1u);

    let row0_y = rgb_to_y(p00) | (rgb_to_y(p10) << 8u) | (rgb_to_y(p20) << 16u) | (rgb_to_y(p30) << 24u);
    let row1_y = rgb_to_y(p01) | (rgb_to_y(p11) << 8u) | (rgb_to_y(p21) << 16u) | (rgb_to_y(p31) << 24u);

    let y_idx0 = by * params.y_stride_u32 + x4;
    dst_nv12[y_idx0] = row0_y;
    dst_nv12[y_idx0 + params.y_stride_u32] = row1_y;

    let avg0 = (p00 + p10 + p01 + p11) * 0.25;
    let avg1 = (p20 + p30 + p21 + p31) * 0.25;

    let uv_word = rgb_to_u(avg0) | (rgb_to_v(avg0) << 8u) | (rgb_to_u(avg1) << 16u) | (rgb_to_v(avg1) << 24u);
    let uv_idx = params.uv_offset_u32 + y2 * params.y_stride_u32 + x4;
    dst_nv12[uv_idx] = uv_word;
}
