// OpenEditroom Multi-Track Compositor Compute Shader (WGSL) — Phase 3.2 Pro Effects
// Single source of truth for Windows (DX12/Vulkan), macOS (Metal), Linux (Vulkan):
// aspect-fit + ClipTransform + Chroma Key (spill suppression) + 32^3 Combined LUT (Look/.cube/Grade/HueSat/Levels)
// + Rounded Feather Mask + Drop Shadow + Wipe + Fade/Dissolve + SourceOver.

struct LayerUniforms {
    scale_x : f32,
    scale_y : f32,
    offset_x : f32,
    offset_y : f32,
    opacity : f32,
    wipe_progress : f32,
    wipe_mode : u32,     // 0 = none, 1 = left-to-right smoothstep reveal
    is_solid : u32,      // 1 = solid_rgba
    solid_r : f32,
    solid_g : f32,
    solid_b : f32,
    solid_a : f32,

    // Chroma key (green/blue screen)
    key_mode : u32,      // 0 = off, 1 = green, 2 = blue
    key_low : f32,
    key_width : f32,
    mask_on : u32,       // 0 = off, 1 = rounded feather mask active

    // Rounded feather mask + drop shadow (in source UV [0..1] space)
    mask_x : f32,
    mask_y : f32,
    mask_w : f32,
    mask_h : f32,
    mask_corners : f32,  // 0..100
    mask_feather : f32,  // normalized fraction of height
    mask_shadow : f32,   // 0..100
    flags : u32,         // bit0 = clear_base (skip base_tex load), bit1 = lut_bypass (skip 3D LUT sample)

    // Mask rotation (clockwise degrees -> cos/sin), invert flag (keepOutside), & inward erosion (0..100)
    mask_rot_cos : f32,
    mask_rot_sin : f32,
    mask_keep_outside : u32, // 0 = keep inside, 1 = keep outside
    mask_erode : f32,        // 0..100 inward morphological erosion

    // Clip-level DropShadow (active when flags bit2 = shadow_only_pass is set)
    ds_r : f32,
    ds_g : f32,
    ds_b : f32,
    ds_opacity : f32,

    ds_offset_x : f32,       // canvas UV fraction (+right)
    ds_offset_y : f32,       // canvas UV fraction (+down)
    ds_blur : f32,           // canvas UV height fraction
    _ds_pad : u32,
};

@group(0) @binding(0) var base_tex : texture_2d<f32>;
@group(0) @binding(1) var src_tex : texture_2d<f32>;
@group(0) @binding(2) var lut_tex : texture_3d<f32>;
@group(0) @binding(3) var lin_sampler : sampler;
@group(0) @binding(4) var dst_tex : texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(5) var<uniform> u : LayerUniforms;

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

fn sample_layer_alpha_at(canvas_uv : vec2<f32>, aspect : f32) -> f32 {
    let centered = canvas_uv - vec2<f32>(0.5 + u.offset_x, 0.5 + u.offset_y);
    let suv = vec2<f32>(centered.x / max(u.scale_x, 1e-5), centered.y / max(u.scale_y, 1e-5)) + vec2<f32>(0.5);
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) {
        return 0.0;
    }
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
        let amount = screen - others;
        ka = 1.0 - smoothstep(u.key_low, u.key_low + u.key_width, amount);
    }
    var ma = 1.0;
    if (u.mask_on == 1u) {
        ma = eval_mask_alpha(suv, aspect);
    }
    return clamp(lpx.a * ka * ma, 0.0, 1.0);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(base_tex);
    if (gid.x >= dims.x || gid.y >= dims.y) {
        return;
    }

    var out_px : vec4<f32>;
    if ((u.flags & 1u) != 0u) {
        out_px = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    } else {
        out_px = textureLoad(base_tex, vec2<i32>(gid.xy), 0);
    }
    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dims);
    let aspect = f32(dims.x) / max(1.0, f32(dims.y));

    // Wipe transition test
    if (u.wipe_mode == 1u && uv.x > u.wipe_progress) {
        textureStore(dst_tex, vec2<i32>(gid.xy), out_px);
        return;
    }

    // Clip-level DropShadow pre-pass (flags bit2):
    // bit3 set => sample pre-blurred 1/4-res two-pass separable Gaussian shadow alpha texture (zero ghosting);
    // bit3 clear => inline fallback for zero-blur or direct mode.
    if ((u.flags & 4u) != 0u) {
        var acc_a = 0.0;
        if ((u.flags & 8u) != 0u) {
            acc_a = textureSampleLevel(src_tex, lin_sampler, uv, 0.0).r;
        } else {
            let sh_center = uv - vec2<f32>(u.ds_offset_x, u.ds_offset_y);
            let blur_y = max(0.0, u.ds_blur);
            if (blur_y < 0.0005) {
                acc_a = sample_layer_alpha_at(sh_center, aspect);
            } else {
                let rx = blur_y / max(aspect, 0.1);
                let ry = blur_y;
                let r_in_x = rx * 0.48;
                let r_in_y = ry * 0.48;
                let d = 0.70710678;
                acc_a += sample_layer_alpha_at(sh_center, aspect) * 0.20;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>( r_in_x, 0.0), aspect) * 0.10;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(-r_in_x, 0.0), aspect) * 0.10;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(0.0,  r_in_y), aspect) * 0.10;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(0.0, -r_in_y), aspect) * 0.10;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>( rx, 0.0), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(-rx, 0.0), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(0.0,  ry), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(0.0, -ry), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>( rx * d,  ry * d), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(-rx * d,  ry * d), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>( rx * d, -ry * d), aspect) * 0.05;
                acc_a += sample_layer_alpha_at(sh_center + vec2<f32>(-rx * d, -ry * d), aspect) * 0.05;
            }
        }
        let sh_a = clamp(acc_a * u.ds_opacity * u.opacity, 0.0, 1.0);
        let sh_rgb = vec3<f32>(u.ds_r, u.ds_g, u.ds_b);
        let out_rgb = sh_rgb * sh_a + out_px.rgb * (1.0 - sh_a);
        let out_a = sh_a + out_px.a * (1.0 - sh_a);
        textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(out_rgb, out_a));
        return;
    }

    let centered = uv - vec2<f32>(0.5 + u.offset_x, 0.5 + u.offset_y);
    let src_uv = vec2<f32>(centered.x / max(u.scale_x, 1e-5), centered.y / max(u.scale_y, 1e-5)) + vec2<f32>(0.5);

    // Optional soft drop shadow under masked clip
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

    var layer_px : vec4<f32>;
    if (u.is_solid == 1u) {
        layer_px = vec4<f32>(u.solid_r, u.solid_g, u.solid_b, u.solid_a);
    } else {
        layer_px = textureSampleLevel(src_tex, lin_sampler, src_uv, 0.0);
    }

    // Green / Blue screen chroma key + spill suppression (matching Editroom ClipEffects.table)
    var key_alpha = 1.0;
    if (u.key_mode == 1u || u.key_mode == 2u) {
        let screen = select(layer_px.g, layer_px.b, u.key_mode == 2u);
        let others = select(max(layer_px.r, layer_px.b), max(layer_px.r, layer_px.g), u.key_mode == 2u);
        let amount = screen - others;
        let gone = smoothstep(u.key_low, u.key_low + u.key_width, amount);
        key_alpha = 1.0 - gone;
        let spill = select(0.0, smoothstep(0.0, u.key_low + u.key_width, amount), amount > 0.0);
        let cleaned = screen - (screen - others) * spill;
        if (u.key_mode == 2u) {
            layer_px.b = cleaned;
        } else {
            layer_px.g = cleaned;
        }
    }

    // Rounded feather mask
    var mask_alpha = 1.0;
    if (u.mask_on == 1u) {
        mask_alpha = eval_mask_alpha(src_uv, aspect);
    }

    // Apply unified 32^3 or 64^3 3D LUT (Look/.cube + Grade + Hue/Sat + Levels), bypassed when identity
    var graded = layer_px.rgb;
    if ((u.flags & 2u) == 0u) {
        let lut_n = max(2.0, f32(textureDimensions(lut_tex).x));
        let l_scale = (lut_n - 1.0) / lut_n;
        let l_off = 0.5 / lut_n;
        let lut_uvw = clamp(layer_px.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * l_scale + vec3<f32>(l_off);
        graded = textureSampleLevel(lut_tex, lin_sampler, lut_uvw, 0.0).rgb;
    }

    let alpha = clamp(layer_px.a * key_alpha * mask_alpha * u.opacity, 0.0, 1.0);
    let out_rgb = graded * alpha + out_px.rgb * (1.0 - alpha);
    let out_a = alpha + out_px.a * (1.0 - alpha);

    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(out_rgb, out_a));
}
