// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <algorithm>
#include <cmath>
#include <utility>

namespace directcut::wgpu_cpu {

inline double cpu_smoothstep(double e0, double e1, double x) {
    const double t = std::clamp((x - e0) / std::max(1e-9, e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

inline double cpu_rec709_to_linear(double v) {
    const double x = std::max(v, 0.0);
    if (x > 1.0) return x;
    return (x < 0.081) ? (x / 4.5) : std::pow((x + 0.099) / 1.099, 1.0 / 0.45);
}

inline double cpu_linear_to_rec709(double v) {
    const double x = std::clamp(v, 0.0, 1.0);
    return (x < 0.018) ? (4.5 * x) : (1.099 * std::pow(x, 0.45) - 0.099);
}

inline double cpu_sd_rounded_box(double px, double py, double hw, double hh, double rad) {
    const double qx = std::abs(px) - hw + rad;
    const double qy = std::abs(py) - hh + rad;
    return std::hypot(std::max(qx, 0.0), std::max(qy, 0.0)) + std::min(std::max(qx, qy), 0.0) - rad;
}

inline double cpu_sd_ellipse(double px_in, double py_in, double ax_in, double ay_in) {
    double ax = std::max(ax_in, 1e-4);
    double ay = std::max(ay_in, 1e-4);
    if (std::abs(ax - ay) < 1e-4) return std::hypot(px_in, py_in) - ax;
    double px = std::abs(px_in), py = std::abs(py_in);
    const bool inside = (px / ax) * (px / ax) + (py / ay) * (py / ay) < 1.0;
    if (px > py) { std::swap(px, py); std::swap(ax, ay); }
    const double l = ay * ay - ax * ax;
    const double m = ax * px / l, m2 = m * m;
    const double n = ay * py / l, n2 = n * n;
    const double c = (m2 + n2 - 1.0) / 3.0, c3 = c * c * c;
    const double q = c3 + m2 * n2 * 2.0;
    const double d = c3 + m2 * n2;
    const double g = m + m * n2;
    double co = 0.0;
    if (d < 0.0) {
        const double h = std::acos(std::clamp(q / std::min(c3, -1e-7), -1.0, 1.0)) / 3.0;
        const double s = std::cos(h), t = std::sin(h) * std::sqrt(3.0);
        const double rx = std::sqrt(std::max(-c * (s + t + 2.0) + m2, 0.0));
        const double ry = std::sqrt(std::max(-c * (s - t + 2.0) + m2, 0.0));
        const double sgn_l = (l > 0.0) ? 1.0 : ((l < 0.0) ? -1.0 : 0.0);
        co = (ry + sgn_l * rx + std::abs(g) / std::max(rx * ry, 1e-6) - m) / 2.0;
    } else {
        const double h = 2.0 * m * n * std::sqrt(std::max(d, 0.0));
        const double s = ((q + h) >= 0.0 ? 1.0 : -1.0) * std::pow(std::abs(q + h), 1.0 / 3.0);
        const double u_val = ((q - h) >= 0.0 ? 1.0 : -1.0) * std::pow(std::abs(q - h), 1.0 / 3.0);
        const double rx = -s - u_val - c * 4.0 + 2.0 * m2;
        const double ry = (s - u_val) * std::sqrt(3.0);
        const double rm = std::hypot(rx, ry);
        co = (ry / std::sqrt(std::max(rm - rx, 1e-6)) + 2.0 * g / std::max(rm, 1e-6) - m) / 2.0;
    }
    const double rx_p = ax * co;
    const double ry_p = ay * std::sqrt(std::max(1.0 - co * co, 0.0));
    return std::hypot(rx_p - px, ry_p - py) * (inside ? -1.0 : 1.0);
}

inline double cpu_sd_heart(double px_in, double py_in, double hw, double hh) {
    const double sx = std::max(hw, 1e-4) / 0.60355339;
    const double sy = std::max(hh, 1e-4) / 0.55177670;
    double px = std::abs(px_in / sx);
    double py = -py_in / sy + 0.55177670;
    double d_unit = 0.0;
    if (py + px > 1.0) {
        d_unit = std::hypot(px - 0.25, py - 0.75) - 0.35355339;
    } else {
        const double d1 = px * px + (py - 1.0) * (py - 1.0);
        const double k = 0.5 * std::max(px + py, 0.0);
        const double d2 = (px - k) * (px - k) + (py - k) * (py - k);
        const double sgn = (px > py) ? 1.0 : ((px < py) ? -1.0 : 0.0);
        d_unit = std::sqrt(std::min(d1, d2)) * sgn;
    }
    return d_unit * std::min(sx, sy);
}

inline double cpu_sd_star5(double px_in, double py_in, double hw_in, double hh_in) {
    const double k1x = 0.809016994375, k1y = -0.587785252292;
    const double k2x = -k1x, k2y = k1y;
    const double hw = std::max(hw_in, 1e-4), hh = std::max(hh_in, 1e-4);
    double px = std::abs(px_in / hw), py = -py_in / hh;
    const double d1 = std::max(k1x * px + k1y * py, 0.0);
    px -= 2.0 * d1 * k1x; py -= 2.0 * d1 * k1y;
    const double d2 = std::max(k2x * px + k2y * py, 0.0);
    px -= 2.0 * d2 * k2x; py -= 2.0 * d2 * k2y;
    px = std::abs(px); py -= 1.0;
    const double rf = 0.38196601;
    const double bax = rf * (-k1y), bay = rf * k1x - 1.0;
    const double h = std::clamp((px * bax + py * bay) / (bax * bax + bay * bay), 0.0, 1.0);
    const double c = py * bax - px * bay;
    const double sgn = (c > 0.0) ? 1.0 : ((c < 0.0) ? -1.0 : 0.0);
    return std::hypot(px - bax * h, py - bay * h) * sgn * std::min(hw, hh);
}

} // namespace directcut::wgpu_cpu
