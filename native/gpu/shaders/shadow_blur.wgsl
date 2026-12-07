// OpenEditroom 1/4-Resolution Two-Pass Separable True Gaussian DropShadow Shader (WGSL)
// Pass 0: Extract offset layer alpha (respecting transform, chroma key, rounded mask & inward erosion) at 1/4 resolution.
// Pass 1: Horizontal 1D true Gaussian blur (17-tap dynamic sigma).
// Pass 2: Vertical 1D true Gaussian blur (17-tap dynamic sigma) -> ghost-free smooth shadow alpha texture.

struct ShadowBlurUniforms {
    scale_x : f32,
    scale_y : f32,
    offset_x : f32,
    offset_y : f32,

    ds_offset_x : f32,
    ds_offset_y : f32,
    sigma_px : f32,     // blur sigma in 1/4-res texels
    step_scale : f32,   // >= 1.0 for ultra-large radii (>32px full-res)

    is_solid : u32,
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

    mask_rot_cos : f32,
    mask_rot_sin : f32,
    mask_keep_outside : u32,
    mask_erode : f32,

    pass_mode : u32,    // 0 = extract alpha, 1 = horiz blur, 2 = vert blur
    canvas_aspect : f32,
    _pad0 : u32,
    _pad1 : u32,
};

@group(0) @binding(0) var src_tex : texture_2d<f32>;
@group(0) @binding(1) var lin_sampler : sampler;
@group(0) @binding(2) var dst_tex : texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<uniform> u : ShadowBlurUniforms;

fn sd_rounded_box(p : vec2<f32>, half_size : vec2<f32>, radius : f32) -> f32 {
    let q = abs(p) - half_size + vec2<f32>(radius);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

fn eval_mask_alpha(suv : vec2<f32>, aspect : f32) -> f32 {
    let half_w = max(0.01, u.mask_w * 0.5) * aspect;
    let half_h = max(0.01, u.mask_h * 0.5);
    let dx = (suv.x - u.mask_x) * aspect;
    let dy = suv.y - u.mask_y;
    let p = vec2<f32>(dx * u.mask_rot_cos + dy * u.mask_rot_sin,
                      -dx * u.mask_rot_sin + dy * u.mask_rot_cos);
    let max_r = min(half_w, half_h);
    let rad = max_r * clamp(u.mask_corners / 100.0, 0.0, 1.0);
    let erode_dist = clamp(u.mask_erode / 100.0, 0.0, 0.95) * max_r * 0.5;
    let dist = sd_rounded_box(p, vec2<f32>(half_w, half_h), rad) + erode_dist;
    let feather = max(0.001, u.mask_feather);
    let inside_a = 1.0 - smoothstep(-feather, 0.001, dist);
    return select(inside_a, 1.0 - inside_a, u.mask_keep_outside != 0u);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dst_dims = textureDimensions(dst_tex);
    if (gid.x >= dst_dims.x || gid.y >= dst_dims.y) {
        return;
    }

    let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(dst_dims);

    if (u.pass_mode == 0u) {
        // Extract offset layer alpha into 1/4-res texture.
        let canvas_uv = uv - vec2<f32>(u.ds_offset_x, u.ds_offset_y);
        let centered = canvas_uv - vec2<f32>(0.5 + u.offset_x, 0.5 + u.offset_y);
        let suv = vec2<f32>(centered.x / max(u.scale_x, 1e-5), centered.y / max(u.scale_y, 1e-5)) + vec2<f32>(0.5);
        var a = 0.0;
        if (suv.x >= 0.0 && suv.x <= 1.0 && suv.y >= 0.0 && suv.y <= 1.0) {
            var lpx : vec4<f32>;
            if (u.is_solid == 1u) {
                lpx = vec4<f32>(0.0, 0.0, 0.0, u.solid_a);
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
                ma = eval_mask_alpha(suv, u.canvas_aspect);
            }
            a = clamp(lpx.a * ka * ma, 0.0, 1.0);
        }
        textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(a, a, a, 1.0));
        return;
    }

    // Separable 17-tap true Gaussian blur (pass_mode 1 = horizontal, 2 = vertical)
    let sigma = max(0.35, u.sigma_px);
    let inv_2s2 = 0.5 / (sigma * sigma);
    let texel = vec2<f32>(1.0 / f32(dst_dims.x), 1.0 / f32(dst_dims.y));
    let axis = select(vec2<f32>(0.0, texel.y), vec2<f32>(texel.x, 0.0), u.pass_mode == 1u) * max(1.0, u.step_scale);

    var acc = 0.0;
    var wsum = 0.0;
    for (var k : i32 = -8; k <= 8; k = k + 1) {
        let dk = f32(k) * max(1.0, u.step_scale);
        let w = exp(-(dk * dk) * inv_2s2);
        let suv = clamp(uv + axis * f32(k), vec2<f32>(0.0), vec2<f32>(1.0));
        acc += textureSampleLevel(src_tex, lin_sampler, suv, 0.0).r * w;
        wsum += w;
    }
    let blurred = clamp(acc / max(wsum, 1e-6), 0.0, 1.0);
    textureStore(dst_tex, vec2<i32>(gid.xy), vec4<f32>(blurred, blurred, blurred, 1.0));
}
