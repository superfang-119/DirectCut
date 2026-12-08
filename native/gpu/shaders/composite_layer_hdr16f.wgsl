// DirectCut 16-bit Floating-Point Linear HDR Multi-Track Compositor Shader (WGSL) — Wave 2 (v2.0.0)
// Operates in true linear-light RGBA16Float working space with 64^3 Float16 3D LUTs,
// rotation, scaleX/scaleY, FlexCrop, BackgroundFill, 16 cinematic transitions,
// chroma key + spill suppression, rounded mask + inward erosion, and separable Gaussian shadow.

struct LayerUniforms {
    scale_x : f32,
    scale_y : f32,
    offset_x : f32,
    offset_y : f32,
    opacity : f32,
    wipe_progress : f32,
    wipe_mode : u32,
    is_solid : u32,
    solid_r : f32,
    solid_g : f32,
    solid_b : f32,
    solid_a : f32,

    key_mode : u32,
    key_low : f32,
    key_width : f32,
    mask_on : u32,

    mask_x : f32,
    mask_y : f32,
    mask_w : f32,
    mask_h : f32,
    mask_corners : f32,
    mask_feather : f32,
    mask_shadow : f32,
    flags : u32,         // bit0=clear_base, bit1=lut_bypass, bit2=shadow_pass, bit3=preblurred_shadow, bit4=bg_blur_fill

    mask_rot_cos : f32,
    mask_rot_sin : f32,
    mask_keep_outside : u32,
    mask_erode : f32,

    ds_r : f32,
    ds_g : f32,
    ds_b : f32,
    ds_opacity : f32,

    ds_offset_x : f32,
    ds_offset_y : f32,
    ds_blur : f32,
    _ds_pad : u32,

    layer_rot_cos : f32,
    layer_rot_sin : f32,
    trans_mode : u32,
    trans_progress : f32,

    crop_top : f32,
    crop_bottom : f32,
    crop_left : f32,
    crop_right : f32,

    crop_radius : f32,
    trans_outgoing : u32,
    time_sec : f32,
    bg_blur_dim : f32,
};

@group(0) @binding(0) var base_tex : texture_2d<f32>;
@group(0) @binding(1) var src_tex : texture_2d<f32>;
@group(0) @binding(2) var lut_tex : texture_3d<f32>;
@group(0) @binding(3) var lin_sampler : sampler;
@group(0) @binding(4) var dst_tex : texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> u : LayerUniforms;

fn rec709_to_linear_ch(v : f32) -> f32 {
    let x = max(v, 0.0);
    if (x > 1.0) {
        return x;
    }
    return select(pow((x + 0.099) / 1.099, 1.0 / 0.45), x / 4.5, x < 0.081);
}

fn rec709_to_linear(c : vec3<f32>) -> vec3<f32> {
    return vec3<f32>(rec709_to_linear_ch(c.r), rec709_to_linear_ch(c.g), rec709_to_linear_ch(c.b));
}

fn hash12(p : vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
    p3 += vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
    return fract((p3.x + p3.y) * p3.z);
}

fn sd_rounded_box(p : vec2<f32>, half_size : vec2<f32>, radius : f32) -> f32 {
    let q = abs(p) - half_size + vec2<f32>(radius);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

fn eval_mask_dist(suv : vec2<f32>, aspect : f32) -> f32 {
    let half_w = max(0.01, u.mask_w * 0.5) * aspect;
    let half_h = max(0.01, u.mask_h * 0.5);
    let dx = (suv.x - u.mask_x) * aspect;
    let dy = suv.y - u.mask_y;
    let p = vec2<f32>(dx * u.mask_rot_cos + dy * u.mask_rot_sin,
                      -dx * u.mask_rot_sin + dy * u.mask_rot_cos);
    let max_r = min(half_w, half_h);
    let rad = max_r * clamp(u.mask_corners / 100.0, 0.0, 1.0);
    let erode_dist = clamp(u.mask_erode / 100.0, 0.0, 0.95) * max_r * 0.5;
    return sd_rounded_box(p, vec2<f32>(half_w, half_h), rad) + erode_dist;
}

fn eval_mask_alpha(suv : vec2<f32>, aspect : f32) -> f32 {
    let dist = eval_mask_dist(suv, aspect);
    let feather = max(0.001, u.mask_feather);
    let inside_a = 1.0 - smoothstep(-feather, 0.001, dist);
    return select(inside_a, 1.0 - inside_a, u.mask_keep_outside != 0u);
}

fn eval_flex_crop_alpha(suv : vec2<f32>, aspect : f32) -> f32 {
    if (u.crop_top <= 0.0001 && u.crop_bottom <= 0.0001 &&
        u.crop_left <= 0.0001 && u.crop_right <= 0.0001 &&
        u.crop_radius <= 0.0001) {
        return 1.0;
    }
    let x0 = u.crop_left;
    let x1 = 1.0 - u.crop_right;
    let y0 = u.crop_top;
    let y1 = 1.0 - u.crop_bottom;
    if (x1 <= x0 + 0.001 || y1 <= y0 + 0.001) { return 0.0; }
    let cx = 0.5 * (x0 + x1);
    let cy = 0.5 * (y0 + y1);
    let eff_aspect = max(0.05, aspect * (max(u.scale_x, 1e-5) / max(u.scale_y, 1e-5)));
    let hw = 0.5 * (x1 - x0) * eff_aspect;
    let hh = 0.5 * (y1 - y0);
    let p = vec2<f32>((suv.x - cx) * eff_aspect, suv.y - cy);
    let rad = min(hw, hh) * clamp(u.crop_radius * 2.0, 0.0, 1.0);
    let d = sd_rounded_box(p, vec2<f32>(hw, hh), rad);
    return 1.0 - smoothstep(-0.0025, 0.0015, d);
}

fn canvas_to_src_uv(canvas_uv : vec2<f32>, aspect : f32) -> vec2<f32> {
    let centered = canvas_uv - vec2<f32>(0.5 + u.offset_x, 0.5 + u.offset_y);
    let ax = centered.x * aspect;
    let ay = centered.y;
    let rx = (ax * u.layer_rot_cos + ay * u.layer_rot_sin) / max(aspect, 0.01);
    let ry = -ax * u.layer_rot_sin + ay * u.layer_rot_cos;
    return vec2<f32>(rx / max(u.scale_x, 1e-5), ry / max(u.scale_y, 1e-5)) + vec2<f32>(0.5);
}

fn sample_layer_alpha_at(canvas_uv : vec2<f32>, aspect : f32) -> f32 {
    let suv = canvas_to_src_uv(canvas_uv, aspect);
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) { return 0.0; }
    let ca = eval_flex_crop_alpha(suv, aspect);
    if (ca <= 0.001) { return 0.0; }
    var lpx : vec4<f32>;
    if (u.is_solid == 1u) {
        lpx = vec4<f32>(u.solid_r, u.solid_g, u.solid_b, u.solid_a);
    } else {
        lpx = textureSampleLevel(src_tex, lin_sampler, suv, 0.0);
    }
    var ka = 1.0;
    if (u.key_mode == 1u || u.key_mode == 2u) {
        let screen = select(lpx.g, lpx.b, u.key_mode == 2u);
        let others = select(max(lpx.r, lpx.b), max(lpx.r, lpx.g), u.key_mode == 2u);
        ka = 1.0 - smoothstep(u.key_low, u.key_low + u.key_width, screen - others);
    }
    var ma = 1.0;
    if (u.mask_on == 1u) { ma = eval_mask_alpha(suv, aspect); }
    return clamp(lpx.a * ka * ma * ca, 0.0, 1.0);
}

fn sample_src_blurred(suv : vec2<f32>, r_y : f32, aspect : f32) -> vec4<f32> {
    if (u.is_solid == 1u) { return vec4<f32>(u.solid_r, u.solid_g, u.solid_b, u.solid_a); }
    let rx = r_y / max(aspect, 0.1);
    let ry = r_y;
    let d = 0.70710678;
    var acc = textureSampleLevel(src_tex, lin_sampler, clamp(suv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.20;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>( rx * 0.5, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.10;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(-rx * 0.5, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.10;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(0.0,  ry * 0.5), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.10;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(0.0, -ry * 0.5), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.10;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>( rx, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(-rx, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(0.0,  ry), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(0.0, -ry), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>( rx * d,  ry * d), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(-rx * d,  ry * d), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>( rx * d, -ry * d), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    acc += textureSampleLevel(src_tex, lin_sampler, clamp(suv + vec2<f32>(-rx * d, -ry * d), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.05;
    return acc;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(base_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) { return; }

    var out_px : vec4<f32>;
    if ((u.flags & 1u) != 0u) {
        out_px = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    } else {
        out_px = textureLoad(base_tex, vec2<i32>(gid.xy), 0);
    }
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dims);
    let aspect = f32(dims.x) / max(1.0, f32(dims.y));

    if ((u.flags & 16u) != 0u) {
        let btm = select(u.trans_mode, 1u, u.trans_mode == 0u && u.wipe_mode == 1u);
        let btp = clamp(select(u.trans_progress, u.wipe_progress, u.trans_mode == 0u && u.wipe_mode == 1u), 0.0, 1.0);
        let bsp = btp * btp * (3.0 - 2.0 * btp);
        var bg_a = clamp(u.opacity, 0.0, 1.0);
        if (btm == 1u && uv.x > bsp) {
            textureStore(dst_tex, vec2<i32>(gid.xy), out_px);
            return;
        } else if (btm == 15u && u.trans_outgoing == 0u) {
            let max_r = length(vec2<f32>(0.5 * aspect, 0.5)) + 0.02;
            let d = length(vec2<f32>((uv.x - 0.5) * aspect, uv.y - 0.5));
            let r = bsp * max_r;
            if (d > r + 0.015) { textureStore(dst_tex, vec2<i32>(gid.xy), out_px); return; }
            bg_a *= (1.0 - smoothstep(r - 0.015, r + 0.015, d));
        } else if (btm >= 3u && u.trans_outgoing == 0u) {
            bg_a *= bsp;
        } else if (btm >= 3u && u.trans_outgoing != 0u) {
            bg_a *= (1.0 - bsp);
        }
        let c_uv = (uv - vec2<f32>(0.5)) / vec2<f32>(max(u.scale_x, 1e-5), max(u.scale_y, 1e-5)) + vec2<f32>(0.5);
        let bpx = sample_src_blurred(c_uv, max(0.008, u.ds_blur), aspect);
        let dim_k = 1.0 - clamp(u.bg_blur_dim, 0.0, 0.95);
        // Linear-light dim multiplication after EOTF transfer (true HDR16F linear domain).
        let bg_lin = rec709_to_linear(bpx.rgb) * dim_k;
        textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(bg_lin * bg_a + out_px.rgb * (1.0 - bg_a), bg_a + out_px.a * (1.0 - bg_a)));
        return;
    }

    if ((u.flags & 4u) != 0u) {
        if ((u.wipe_mode == 1u || u.trans_mode == 1u) && uv.x > u.wipe_progress) {
            textureStore(dst_tex, vec2<i32>(gid.xy), out_px);
            return;
        }
        var acc_a = 0.0;
        if ((u.flags & 8u) != 0u) {
            acc_a = textureSampleLevel(src_tex, lin_sampler, uv, 0.0).r;
        } else {
            acc_a = sample_layer_alpha_at(uv - vec2<f32>(u.ds_offset_x, u.ds_offset_y), aspect);
        }
        let sh_a = clamp(acc_a * u.ds_opacity * u.opacity, 0.0, 1.0);
        let sh_rgb = rec709_to_linear(vec3<f32>(u.ds_r, u.ds_g, u.ds_b));
        textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(sh_rgb * sh_a + out_px.rgb * (1.0 - sh_a), sh_a + out_px.a * (1.0 - sh_a)));
        return;
    }

    let tm = select(u.trans_mode, 1u, u.trans_mode == 0u && u.wipe_mode == 1u);
    let tp = clamp(select(u.trans_progress, u.wipe_progress, u.trans_mode == 0u && u.wipe_mode == 1u), 0.0, 1.0);
    let sp = tp * tp * (3.0 - 2.0 * tp);

    var eff_uv = uv;
    var trans_alpha = 1.0;
    var trans_blur = 0.0;
    var trans_motion_x = 0.0;
    var trans_radial = 0.0;
    var trans_rgb_split = 0.0;
    var trans_add_rgb = vec3<f32>(0.0);

    if (tm == 1u) {
        if (uv.x > sp) { textureStore(dst_tex, vec2<i32>(gid.xy), out_px); return; }
    } else if (tm == 3u || tm == 4u) {
        let dir = select(1.0, -1.0, tm == 3u);
        trans_motion_x = sin(tp * 3.14159265) * 0.055;
        eff_uv.x = select(uv.x + dir * (1.0 - sp), uv.x - dir * sp, u.trans_outgoing != 0u);
    } else if (tm == 5u) {
        trans_radial = sin(tp * 3.14159265) * 0.025;
        let z = select(1.0 + 0.42 * (1.0 - sp), 1.0 - 0.08 * sin(tp * 3.14159265) + 0.42 * tp * tp, u.trans_outgoing != 0u);
        eff_uv = (uv - vec2<f32>(0.5)) / max(0.2, z) + vec2<f32>(0.5);
        if (u.trans_outgoing == 0u) { trans_alpha = smoothstep(0.15, 0.85, tp); }
    } else if (tm == 6u) {
        let s = pow(sin(tp * 3.14159265), 2.0);
        trans_rgb_split = 0.014 * s;
        eff_uv = (uv - vec2<f32>(0.5)) / (1.0 + 0.08 * s) + vec2<f32>(0.5 + sin(tp * 47.0 + u.time_sec * 13.0) * 0.042 * s, 0.5 + cos(tp * 53.0 + u.time_sec * 17.0) * 0.032 * s);
        if (u.trans_outgoing == 0u) { trans_alpha = smoothstep(0.30, 0.70, tp); }
    } else if (tm == 7u) {
        trans_blur = sin(tp * 3.14159265) * 0.040;
        if (u.trans_outgoing == 0u) { trans_alpha = smoothstep(0.22, 0.78, tp); }
    } else if (tm == 8u && u.trans_outgoing == 0u) {
        let n = hash12(floor(uv * vec2<f32>(64.0, 36.0)) * 0.17) * 0.25 + 0.75 * (0.5 + 0.5 * sin(uv.x * 11.0 + uv.y * 7.0));
        let edge = tp * 1.35 - n * 0.35;
        trans_alpha = smoothstep(0.0, 0.28, edge);
        trans_add_rgb = vec3<f32>(1.0, 0.38, 0.05) * exp(-pow((edge - 0.14) * 9.0, 2.0)) * sin(tp * 3.14159265);
    } else if (tm == 9u && u.trans_outgoing == 0u) {
        let fold = sp * 1.15 - 0.075;
        let d_fold = fold - (uv.x * 0.75 + uv.y * 0.25);
        if (d_fold < -0.05) { textureStore(dst_tex, vec2<i32>(gid.xy), out_px); return; }
        trans_alpha = smoothstep(-0.04, 0.03, d_fold);
        trans_add_rgb = vec3<f32>(exp(-pow(d_fold * 22.0, 2.0)) * 0.30);
    } else if (tm == 10u) {
        let bell = sin(tp * 3.14159265);
        let rn = hash12(vec2<f32>(floor(uv.y * 24.0), floor(tp * 16.0) + 5.0));
        eff_uv.x = uv.x + select(0.0, (rn - 0.5) * 0.14 * bell, rn > 0.48);
        trans_rgb_split = 0.022 * bell;
        if (u.trans_outgoing == 0u) { trans_alpha = select(0.0, 1.0, tp + (rn - 0.5) * 0.28 > 0.5); }
    } else if (tm == 11u) {
        trans_add_rgb = vec3<f32>(exp(-pow((tp - 0.5) * 5.2, 2.0)) * 1.2);
        if (u.trans_outgoing == 0u) { trans_alpha = smoothstep(0.35, 0.65, tp); }
    } else if (tm == 12u) {
        let z = select(1.0 + 0.25 * (1.0 - sp), 1.0 + 0.25 * sp, u.trans_outgoing != 0u);
        eff_uv = (uv - vec2<f32>(0.5)) / max(0.2, z) + vec2<f32>(0.5);
        trans_radial = sin(tp * 3.14159265) * 0.055;
        if (u.trans_outgoing == 0u) { trans_alpha = smoothstep(0.18, 0.82, tp); }
    } else if (tm == 13u) {
        eff_uv.x = select(uv.x - (1.0 - sp), uv.x + sp, u.trans_outgoing != 0u);
    } else if (tm == 14u) {
        eff_uv.y = select(uv.y - (1.0 - sp), uv.y + sp, u.trans_outgoing != 0u);
    } else if (tm == 15u && u.trans_outgoing == 0u) {
        let max_r = length(vec2<f32>(0.5 * aspect, 0.5)) + 0.02;
        let d = length(vec2<f32>((uv.x - 0.5) * aspect, uv.y - 0.5));
        let r = sp * max_r;
        if (d > r + 0.015) { textureStore(dst_tex, vec2<i32>(gid.xy), out_px); return; }
        trans_alpha = 1.0 - smoothstep(r - 0.015, r + 0.015, d);
    }

    let src_uv = canvas_to_src_uv(eff_uv, aspect);

    if (u.mask_on == 1u && u.mask_keep_outside == 0u && u.mask_shadow > 0.5) {
        let sh_uv = src_uv - vec2<f32>(0.0, 0.012);
        if (sh_uv.x >= -0.05 && sh_uv.x <= 1.05 && sh_uv.y >= -0.05 && sh_uv.y <= 1.05) {
            let dist = eval_mask_dist(sh_uv, aspect);
            let blur = 0.02 + (u.mask_shadow / 100.0) * 0.04;
            let sh_a = (1.0 - smoothstep(-blur * 0.3, blur, dist)) * clamp(u.mask_shadow / 100.0 * 0.65, 0.0, 0.75) * u.opacity;
            out_px = vec4<f32>(out_px.rgb * (1.0 - sh_a), out_px.a);
        }
    }

    if (src_uv.x < 0.0 || src_uv.x > 1.0 || src_uv.y < 0.0 || src_uv.y > 1.0) {
        textureStore(dst_tex, vec2<i32>(gid.xy), out_px);
        return;
    }

    let crop_alpha = eval_flex_crop_alpha(src_uv, aspect);
    if (crop_alpha <= 0.001) {
        textureStore(dst_tex, vec2<i32>(gid.xy), out_px);
        return;
    }

    var layer_px : vec4<f32>;
    if (u.is_solid == 1u) {
        layer_px = vec4<f32>(u.solid_r, u.solid_g, u.solid_b, u.solid_a);
    } else if (trans_blur > 0.0005) {
        layer_px = sample_src_blurred(src_uv, trans_blur, aspect);
    } else if (trans_motion_x > 0.0005) {
        var acc = textureSampleLevel(src_tex, lin_sampler, src_uv, 0.0) * 0.30;
        acc += textureSampleLevel(src_tex, lin_sampler, clamp(src_uv + vec2<f32>( trans_motion_x * 0.5, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.20;
        acc += textureSampleLevel(src_tex, lin_sampler, clamp(src_uv + vec2<f32>(-trans_motion_x * 0.5, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.20;
        acc += textureSampleLevel(src_tex, lin_sampler, clamp(src_uv + vec2<f32>( trans_motion_x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.15;
        acc += textureSampleLevel(src_tex, lin_sampler, clamp(src_uv + vec2<f32>(-trans_motion_x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0) * 0.15;
        layer_px = acc;
    } else if (trans_radial > 0.0005) {
        let dir = src_uv - vec2<f32>(0.5);
        var acc = vec4<f32>(0.0);
        for (var i : i32 = 0; i < 5; i = i + 1) {
            let f = 1.0 - (f32(i) * 0.25) * trans_radial * 5.0;
            let ruv = clamp(vec2<f32>(0.5) + dir * f, vec2<f32>(0.0), vec2<f32>(1.0));
            acc += textureSampleLevel(src_tex, lin_sampler, ruv, 0.0) * 0.20;
        }
        layer_px = acc;
    } else if (trans_rgb_split > 0.0005) {
        let c_g = textureSampleLevel(src_tex, lin_sampler, src_uv, 0.0);
        let c_r = textureSampleLevel(src_tex, lin_sampler, clamp(src_uv + vec2<f32>(trans_rgb_split, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).r;
        let c_b = textureSampleLevel(src_tex, lin_sampler, clamp(src_uv - vec2<f32>(trans_rgb_split, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).b;
        layer_px = vec4<f32>(c_r, c_g.g, c_b, c_g.a);
    } else {
        layer_px = textureSampleLevel(src_tex, lin_sampler, src_uv, 0.0);
    }

    var key_alpha = 1.0;
    if (u.key_mode == 1u || u.key_mode == 2u) {
        let screen = select(layer_px.g, layer_px.b, u.key_mode == 2u);
        let others = select(max(layer_px.r, layer_px.b), max(layer_px.r, layer_px.g), u.key_mode == 2u);
        let amount = screen - others;
        key_alpha = 1.0 - smoothstep(u.key_low, u.key_low + u.key_width, amount);
        let spill = select(0.0, smoothstep(0.0, u.key_low + u.key_width, amount), amount > 0.0);
        let cleaned = screen - (screen - others) * spill;
        if (u.key_mode == 2u) { layer_px.b = cleaned; } else { layer_px.g = cleaned; }
    }

    var mask_alpha = 1.0;
    if (u.mask_on == 1u) { mask_alpha = eval_mask_alpha(src_uv, aspect); }

    var linear_rgb : vec3<f32>;
    if ((u.flags & 2u) == 0u) {
        let lut_n = max(2.0, f32(textureDimensions(lut_tex).x));
        let l_scale = (lut_n - 1.0) / lut_n;
        let l_off = 0.5 / lut_n;
        let lut_uvw = clamp(layer_px.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * l_scale + vec3<f32>(l_off);
        linear_rgb = max(textureSampleLevel(lut_tex, lin_sampler, lut_uvw, 0.0).rgb, vec3<f32>(0.0));
    } else {
        linear_rgb = rec709_to_linear(layer_px.rgb);
    }

    linear_rgb = max(linear_rgb + trans_add_rgb, vec3<f32>(0.0));
    let alpha = clamp(layer_px.a * key_alpha * mask_alpha * crop_alpha * trans_alpha * u.opacity, 0.0, 1.0);
    let out_rgb = linear_rgb * alpha + out_px.rgb * (1.0 - alpha);
    let out_a = alpha + out_px.a * (1.0 - alpha);

    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(out_rgb, out_a));
}
