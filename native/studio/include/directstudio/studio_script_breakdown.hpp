// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

#pragma once

#include <nlohmann/json.hpp>

namespace directstudio {

nlohmann::json make_script_breakdown(const nlohmann::json& draft);
nlohmann::json audit_script_breakdown(const nlohmann::json& breakdown);

} // namespace directstudio
