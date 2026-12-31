// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * Curated example image prompts adapted from the public prompt gallery
 * at https://yooai.site/zh-hans/image (bundled locally for offline use).
 * Original prompt wording is preserved; titles are localized for browsing.
 */

export interface ImagePromptCategory {
  id: string
  labelZh: string
  labelEn: string
}

export interface ImagePromptExample {
  id: string
  catId: string
  kind: 'character' | 'prop' | 'scene'
  titleZh: string
  titleEn: string
  prompt: string
  lang: 'zh' | 'en' | 'ja'
  aspectRatio: string
  sourceUrl: string
}

export const IMAGE_PROMPT_CATEGORIES: ImagePromptCategory[] = [
  {
    "id": "portrait",
    "labelZh": "人像写真",
    "labelEn": "Portrait"
  },
  {
    "id": "fashion",
    "labelZh": "时尚穿搭",
    "labelEn": "Fashion"
  },
  {
    "id": "anime",
    "labelZh": "动漫插画",
    "labelEn": "Anime & Illustration"
  },
  {
    "id": "guofeng",
    "labelZh": "古风中式",
    "labelEn": "Chinese Classical"
  },
  {
    "id": "product",
    "labelZh": "产品商业",
    "labelEn": "Product & Commercial"
  },
  {
    "id": "food",
    "labelZh": "美食饮品",
    "labelEn": "Food & Drink"
  },
  {
    "id": "nature",
    "labelZh": "自然风光",
    "labelEn": "Nature & Landscape"
  },
  {
    "id": "architecture",
    "labelZh": "城市建筑",
    "labelEn": "Architecture"
  },
  {
    "id": "poster",
    "labelZh": "海报设计",
    "labelEn": "Poster Design"
  },
  {
    "id": "art",
    "labelZh": "艺术绘画",
    "labelEn": "Art & Painting"
  },
  {
    "id": "fantasy",
    "labelZh": "奇幻幻想",
    "labelEn": "Fantasy"
  }
]

export const IMAGE_PROMPT_EXAMPLES: ImagePromptExample[] = [
  {
    "id": "portrait_1",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "高角度特写人像，手指抵唇",
    "titleEn": "High-Angle Close-Up Portrait with Finger to Lips",
    "prompt": "High-angle Portrait × Dutch Angle × Finger-to-Lips Pose × Chin Down Eyes Up × Intimate Framing",
    "lang": "en",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/s3v32gc3-high-angle-close-up-portrait-with-finger-to-lips"
  },
  {
    "id": "portrait_2",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "黑底白衬衫的极简黑白侧脸人像",
    "titleEn": "Monochrome profile portrait, white shirt on black",
    "prompt": "主題：\n黒地に浮かぶ白シャツ\n\n主体：\n20代の成人女性。肩から腰までを細長く中央に置き、胴と顔を画面右に向け、胸を反らして顎を上げる。\n\n人物・表情：\n横顔に近く、両目を閉じてまつ毛を伏せる。鼻筋から鼻先、少し開いた唇、顎下を横から浮かせる。灰色の明暗で表した肩に届く重なりのある髪。前髪が片目に落ち、外向きの毛先が首を囲む。頬骨、鼻先と顎の上に柔らかい白の光、目の周りと首筋には中間の灰色を残す。\n\n服装・ポーズ：\n白の襟付きシャツを深く開け、袖を肘の下までまくる。黒いタックパンツ、後ろへ出したシャツの裾。肩を後ろに引き、両手を腰脇のポケットへ入れる。手前側の肘だけがシャツの輪郭からやや張り出す。\n\n背景・光：\n光量を落とした無地の背景を一面黒くし、手前の白い襟と顔を分離する。\n\n構図・カメラ：\n目線に近い高さで体を斜め横から捉え、髪の上から腰下までを縦に切り取る。画面左に黒い余白。\n\n質感・スタイル：\nモノクロのスタジオ写真。白い布のしわに淡い灰色を残し、黒の背景に髪の外縁を細く浮かべる。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/r7a9htf9-monochrome-profile-portrait-white-shirt-on-black"
  },
  {
    "id": "portrait_3",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "法式复古杂志封面风的电话主题角色写真",
    "titleEn": "French Vintage Magazine Cover Phone Portrait",
    "prompt": "【角色】，明确成年真人 Cos，保留角色标志性发型、发色、瞳色、代表色与关键身份配饰，将角色转译为1960年代法国女性生活方式杂志封面。\n\n1960s French Lifestyle Magazine × Retro Telephone Photography × Nouvelle Vague × Vintage Boudoir Interior × Japanese Analog Portrait。\n\n3:4竖版，近距离半身构图，摄影机位于人物正前方略偏高的位置，向下俯拍约20度，画面带有轻微倾斜，模拟一张被偶然捕捉的私人生活照片。\n\n人物侧坐在一张粉色丝绒沙发上，上半身向一侧倾斜，肩膀自然抬起，用一侧肩膀与耳朵夹住一只复古奶油白色有线电话听筒。\n\n一只手轻轻握住听筒下端，另一只手用食指随意缠绕着螺旋形电话线。电话线从人物脸颊旁边垂下，经过手腕与身体，在画面下方形成醒目的连续曲线。\n\n人物突然转头望向摄影机，嘴唇微微张开，眼神中带有轻微惊讶，仿佛在通话过程中被摄影者打断。\n\n角色穿着低饱和玫瑰粉色缎面衬衫，宽大白色蕾丝领口，袖口具有柔软荷叶边，佩戴复古圆形耳夹与细小金色手链。\n\n头发经过略微夸张的蓬松卷发处理，保留自然散落的碎发，并根据角色身份重新设计发夹与服装装饰。\n\n真实成年女性五官，自然皮肤纹理，暖粉色腮红，细长黑色眼线，浅玫瑰色口红，带有轻微疲惫感的眼神。\n\n背景为模糊的复古法国公寓，暗粉色墙纸、奶油色台灯、木质边桌与一部旋转拨号电话机，仅保留少量可辨识环境元素。\n\n使用暖黄色室内灯光与正面直闪混合照明，人物面部明亮，背景略微压暗，身后出现柔和而清晰的闪光灯阴影。\n\n整体采用旧玫瑰粉、奶油白、焦糖棕、暗红与暖灰色，明显胶片颗粒、轻微偏色、局部高光溢出、纸张印刷网点与老照片褪色效果。\n\n画面左上方加入巨大深红色复古斜体衬线标题“Allô ?”，问号与卷曲电话线形成视觉呼应。\n\n整体视觉：午夜电话 × 法式旧公寓 × 粉色丝绒 × 意外回眸 × 私人抓拍 × 复古直闪胶片。\n\n右下角极小手写签名“ChenLin”，末尾一个青金石蓝小圆点。除主标题与签名外无其他文字，单张完整杂志封面，禁止拼图、宫格与分屏。\n\n角色池：八重神子、丽莎、娜维娅、卡芙卡、姬子、爱莉希雅、罗宾、蒂法、娜美。\n每次随机选择一名角色，禁止混合不同角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/xcncbmaa-french-vintage-magazine-cover-phone-portrait"
  },
  {
    "id": "portrait_4",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "倚在编织靠垫上窗边仰望手机的竖版照片",
    "titleEn": "Vertical photo: gazing at phone by window on knit cushion",
    "prompt": "主題：\n窓辺で見上げるスマートフォン\n\n主体：\n20代の成人女性。白いラグ上に斜めに寝そべり、画面右の丸いクッションへ上体を預ける。腰と両腿は左下へ伸び、顔は右上を向く。\n\n人物・表情：\n丸い頬と小さな顎、灰褐色の目で右上のスマートフォンを見る。ピンクの唇を少し開く。肩にかかる明るい茶色のゆるいウェーブ、薄い前髪と頬横の長い束。明るいベージュの肌に頬の赤み。大窓の光が肩と胸を柔らかく照らし、顔の下部に淡い影。\n\n服装・ポーズ：\n白い細ストラップのサテン調ミニドレス。深いV首、腰両側の開き、腹からスカートへ細かなギャザー。裾横に金色リングと細紐。画面右の上腕を大きいクッションへ預け、前腕を上げてスマートフォンを顔の右上に縦持ちする。左手は腰から上腿へ指を伸ばして置く。脚は左下で途中から枠外。\n\n背景・光：\n右手前の大きな白い編みクッションが身体の背側を支える。後ろに大窓と緑の庭、中央左に大きな鉢植え。左奥に細い金色の机、丸い鏡と球形ランプ、白い床。\n\n構図・カメラ：\n正面寄りの少し高い位置から斜めに見下ろす縦写真。スマートフォンは右上で全体が入り、顔を隠さない。腿は左下へ大きく伸び、膝先は枠外。\n\n質感・スタイル：\n柔らかな白と木と緑の写真。ドレスの艶と細い皺、粗いクッション編み、肌の滑らかな光。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ndnwx5g8-vertical-photo-gazing-at-phone-by-window-on-knit-cushion"
  },
  {
    "id": "portrait_5",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "圆眼镜与白色高领毛衣女性竖构图肖像",
    "titleEn": "Vertical portrait: woman in round glasses, white turtleneck",
    "prompt": "主題：\n白いタートルと丸眼鏡\n\n主体：\n20代の成人女性。茶色いベンチ席に座った上半身が中央を占め、肩をややすぼめて頭を画面左へ傾ける。\n\n人物・表情：\n丸みを帯びた眼鏡に縁取られた茶の目で正面を見る。やや細長い顔に小さな顎、淡い紅の唇をわずかに開く。茶の髪を後ろへ寄せ、薄い前髪と頬脇の細い毛束を残す。画面左の肩に長い巻き毛が落ちる。明るい肌に控えめな血色。顎下と眼鏡の下端に柔らかい影が沿う。\n\n服装・ポーズ：\n生成りの体に沿う長袖タートルネック、紐の付いた灰色のスウェットパンツ、細い濃色フレームの眼鏡。両上腕を体の脇に寄せ、左右の袖を膝の間へ向けて下ろす。手先は下端にかかる。\n\n背景・光：\n背中の後ろに茶色の張り地、上に石材の壁と黒枠の窓。画面右下の卓の角に透明な飲み物の容器とストロー。\n\n構図・カメラ：\n少し上から正面に近い縦位置で頭から膝元まで。卓の角を画面右端にだけ入れる。\n\n質感・スタイル：\n室内の落ち着いた茶と生成りの配色、眼鏡の細い反射とリブの筋を穏やかな陰影で描く。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/rx2zsgcm-vertical-portrait-woman-in-round-glasses-white-turtleneck"
  },
  {
    "id": "portrait_6",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "复古犯罪电影风格的外星贵族肖像",
    "titleEn": "Alien Aristocrat Portrait in Retro Crime Film Style",
    "prompt": "Cinematic movie still. Extraterrestrial gangster crime thriller. \"your subject here\". The palette is #202823, #526B68, #827D59, #A44339, #C9AD79. Uncanny photorealistic extraterrestrial dreamcore aesthetic, sophisticated 1970s gangster cinema, biologically convincing alien anatomy, oversized reflective glass-like eyes, intricate organic skin microtextures, practical creature prosthetic realism, extravagant retro tailoring, richly patterned fabrics, decadent vintage luxury interiors, deep greenish-black shadows, faded petroleum-teal midtones, dusty olive undertones, muted oxblood-red accents, antique champagne-gold highlights, harsh direct photographic flash mixed with dim tungsten ambient illumination, authentic optical reflections, slightly underexposed film photography, pronounced organic 35mm film grain, subtle film scratches, imperfect analog color reproduction, restrained optical halation, intimate wide-angle cinematography, sophisticated unsettling atmosphere, tactile live-action photographic realism, no illustration, no cartoon, no anime, no text, no logos --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/h9hgauj5-alien-aristocrat-portrait-in-retro-crime-film-style"
  },
  {
    "id": "portrait_7",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "动漫游戏女角色真人化日常纪实写真",
    "titleEn": "Anime & Game Heroine in Real-Life Documentary Photo",
    "prompt": "動漫遊戲女角色 × Everyday Poetics 日常詩學 × Intimate Photography 親密紀實攝影 × High Key Photography 高調攝影。\n\n每張獨立抽取一位不同的成年動漫遊戲女角色，將其真人化，保留具有辨識度的五官、髮型、代表色及個人氣質。\n\n將角色置於平凡而真實的日常生活中，自由選擇水滴、晨光、植物、昆蟲、食物、透明器皿或其他微小事物作為畫面的詩意線索。\n\n捕捉人物與這些事物自然互動的瞬間，利用近距離視角、淺景深與光線變化，讓細微的生活現象和角色自身的象徵意象產生呼應。\n\n人物與微小事物共同構成畫面的情感重心，保留可辨識的角色特徵。\n\n柔和自然光、通透的高調曝光、細膩的色彩、安靜的留白，呈現具有生命感的日常攝影。\n\n1:1 方形，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=6",
    "lang": "zh",
    "aspectRatio": "1:1",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ju325kdu-anime-game-heroine-in-real-life-documentary-photo"
  },
  {
    "id": "portrait_8",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "下班后逛精品超市的都市女性生活照",
    "titleEn": "After-Work Boutique Supermarket: Urban Woman Lifestyle Photo",
    "prompt": "周二下班，去精品超市挑今晚的食材。象牙白真丝衬衫配驼色铅笔裙，拎着购物篮慢慢逛。一盒小番茄、一束罗勒，晚餐就齐了。\n\nTuesday after work, a quiet grocery run for tonight. Ivory silk shirt and camel pencil skirt, basket in hand. Cherry tomatoes, a bunch of basil — dinner is set.",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/kqhnyck2-after-work-boutique-supermarket-urban-woman-lifestyle-photo"
  },
  {
    "id": "portrait_9",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "斑驳树影下托腮的花纹薄纱袖女性肖像",
    "titleEn": "Floral-Sleeve Woman Resting Chin in Dappled Light Portrait",
    "prompt": "主題：\n花の袖に落ちる木漏れ日\n\n主体：\n20代の成人女性。花柄の袖を着た人物が画面いっぱいに前へ身を寄せ、片頬に手を添えて斜め右を見る。\n\n人物・表情：\n柔らかな頬から小さな顎へ。横に長い茶の瞳を画面右へ流し、口角を上げて唇を閉じる。明るい茶の長い髪。真ん中寄りで分けた前髪が眉と頬に薄くかかり、肩へ緩く波打つ。頬は桃色、額と腕に暖かな日差し。葉の影が胸元や肩を細かく横切る。\n\n服装・ポーズ：\n生成り地に小さな桃色の花を散らした透けるパフ袖とレースの胸元。花形の揺れる耳飾り、華奢な首飾りと重ねた腕輪。画面右の肘を下方につけて頬を掌で受け、手首の腕輪を見せる。反対の肩と袖は左の手前。\n\n背景・光：\n後ろの葉と白い小花に日が差し、右下の木の座面の縁が人物の後ろにのぞく。\n\n構図・カメラ：\n目の高さ近くで斜め正面から顔と上半身に寄る縦構図。髪の上と両腕の一部が端で切れる。\n\n質感・スタイル：\n明るい茶と花の淡色、背景の濃緑。日なたの細い毛と薄い袖の刺繍を鮮明に出す。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/qeuezuye-floral-sleeve-woman-resting-chin-in-dappled-light-portrait"
  },
  {
    "id": "portrait_10",
    "catId": "portrait",
    "kind": "character",
    "titleZh": "红色迷你裙抬起手臂的圣诞室内肖像",
    "titleEn": "Christmas Indoor Portrait: Red Mini Dress, Raised Arm",
    "prompt": "主題：\n欄干の前で腕を伸ばす赤いミニドレス\n\n主体：\n20代の成人女性。欄干の前に立ち、細い胴を斜めに傾けて両腕を頭上へ長く伸ばす。短い裾が鐘形に開く。\n\n人物・表情：\n顔を少し傾け、こちらを見て唇を軽く開く。頬から細い顎へ滑らかな線。\n薄い茶色の前髪と柔らかく巻いた肩ほどの毛先。首に光る短い飾り。\n室内灯が腕から頬を淡い暖色に照らし、肩下に柔らかい陰をつくる。\n\n服装・ポーズ：\n白い毛で縁取った肩紐なしの赤いベルベット調コルセットドレス。前に細い縦線と小リボン、白毛の短いフレア裾、画面左の腰にのぞく黒いリボン、黒い手袋。\n左右の腕を上げ、手首を離したまま、頭上で黒い手袋の指先だけを重ねる。両腿を寄せて少しずらす。\n\n背景・光：\n手前から腰の後ろを金属欄干と緑の飾りが横切る。奥にツリー、シャンデリア、額と赤いカーテン。\n\n構図・カメラ：\n正面の縦位置に手袋の先から太腿まで。頭上の余白を上げた腕が占める。\n\n質感・スタイル：\n赤の縦ひだの陰と白い毛縁の起伏、金の欄干や細い灯りの反射を描き分ける。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/i5q25w5r-christmas-indoor-portrait-red-mini-dress-raised-arm"
  },
  {
    "id": "fashion_1",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "千禧糖果未来主义虹彩玻璃纸杂志封面",
    "titleEn": "Y2K Candy Futurism Iridescent Cellophane Cover",
    "prompt": "【角色】，保留角色标志性发型、发色、瞳色、面部特征、服装结构与关键身份饰件，将角色转译为明确成年真人 Cos。\n\nIridescent Cellophane × Candy Futurism × Experimental Beauty Editorial × Y2K Luxury Fashion × Holographic Material Study。\n\n9:16竖版实验时尚杂志海报，极近距离斜向胸肩肖像，人物面部占据画面中央偏左约70%，头发与肩膀大胆裁切出画框。\n\n摄影机略高于人物眼睛，向下轻微俯拍，人物下巴自然收拢，眼睛向上看向镜头，一侧眉毛轻轻抬起，神情慵懒、冷淡，带有轻微玩味感。\n\n一张尺寸巨大的透明虹彩玻璃纸从画面左下方延伸至右上方，在人物面部前方形成具有强烈方向感的不规则折叠结构。\n\n人物双手分别捏住玻璃纸的不同边缘，将薄膜轻轻向两侧拉开，使一侧眼睛与嘴唇完全露出，另一侧脸颊与部分头发透过透明薄膜显现。\n\n玻璃纸与面部之间保持自然空气间隙，薄膜自由悬垂，具有真实的折痕、张力、细小褶皱与锋利的反光边缘。\n\n不同角度的薄膜表面分别反射泡泡糖粉、电光青、淡柠檬黄、薰衣草紫与珍珠白色，透明区域能够清晰看见后方发生轻微折射的真实人物。\n\n角色服饰重新设计为透明欧根纱、珠光缎面、彩色亚克力与细小金属扣件组合，保留原设剪影与代表性结构。\n\n妆容采用水晶亮片眼影、透明果冻唇釉与高明度粉色腮红，皮肤保留真实纹理，眼睛明亮锐利。\n\n采用大面积白色柔光与两侧高饱和粉蓝渐变光源，薄膜表面产生密集而富有层次的光学反射。\n\n背景为奶油白渐变至极浅泡泡糖粉色，右上方使用纤细衬线英文标题「CANDY STATIC」，搭配日文「透明なノイズ」、微型条形码与极简编辑信息。\n\n画面右侧约5%边缘竖排极小签名“ChenLin”，末尾一颗荧光粉色小圆点。\n\n整体甜美、锐利、轻盈，融合千禧年美妆广告与未来主义包装设计，避免厚重塑料质感、廉价彩色滤镜与卡通化人脸。\n\n角色池：八重神子、芙宁娜、妮露、娜维娅、罗宾、爱莉希雅、伊甸、丽莎、春丽、娜美。\n\n每次仅选择一名角色，不混合角色特征。每张独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\nn=5",
    "lang": "ja",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ba2uqgmn-y2k-candy-futurism-iridescent-cellophane-cover"
  },
  {
    "id": "fashion_2",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "古希腊女神手持金苹果真人Cos写真",
    "titleEn": "Greek Goddess Holding a Golden Apple: Cosplay Photos",
    "prompt": "【角色】，明确成年的女性角色 Cos，高质量真人化古希腊神话摄影。保留角色的发型、发色、瞳色、标志性配饰与代表色，将角色重新演绎为手持黄金苹果的阿芙洛狄忒女神。\n\nAphrodite × The Golden Apple × Classical Contrapposto × Luxury Beauty Editorial × Antique Gold Aesthetic。\n\n9:16竖版，近距离半身至髋部构图，摄影机位于人物正前方略偏右侧，机位与人物腰腹上方基本齐平。\n\n人物身体向画面左侧旋转约40度，骨盆保留原本方向，上半身重新向摄影机方向扭转，肩线与腰线之间形成明显的反向角度。\n\n一只手自然托起一枚表面光滑的纯金苹果，苹果停留在嘴唇前方约5厘米的位置。人物低头凝视苹果，嘴唇微微张开，神情平静、克制，带有轻微的犹豫与神秘感。\n\n另一只手轻轻扶住腰侧，手指自然贴合衣物褶皱，手肘向外展开，在身体侧面形成优雅的三角形负空间。\n\n角色穿着象牙白色不对称希腊长裙，单侧肩膀以精致黄金月桂叶胸针固定，柔软的丝绸从肩部斜向穿过身体，在腰侧汇聚成雕塑般的放射形褶皱。\n\n腰间佩戴纤细的古希腊黄金腰带，少量金色链条随着身体倾斜自然垂落，服装完整覆盖身体，依靠剪裁与光影呈现自然腰腹曲线。\n\n黄金苹果拥有真实的镜面金属反射，表面隐约映出人物面部、指尖与神殿立柱，柔和金色反光落在下巴、嘴唇与手指之间。\n\n背景为浅米色石灰岩神殿与模糊的古典立柱，一束午后阳光从高处斜向照入，空气中悬浮着细小尘埃。\n\n整体配色为象牙白、古董金、暖杏色、浅赭石与少量角色代表色。柔和明暗法，细腻皮肤微纹理，真实金属材质，数字中画幅摄影，80mm镜头，时装杂志级构图。\n\n右下角极小古金色手写签名“ChenLin”，除此之外没有任何文字。\n\n每张独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\n角色池：八重神子、卡芙卡、姬子、凝光、丽莎、娜维娅、波雅·汉库克、不知火舞、翡翠。每次随机选择一名成年角色，不混合角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/33ib2cwe-greek-goddess-holding-a-golden-apple-cosplay-photos"
  },
  {
    "id": "fashion_3",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "白色泳装搭配厚底运动鞋，拱形房间全身照",
    "titleEn": "Full-body shot: white swimsuit, platform sneakers, arched room",
    "prompt": "主題：\n白いスニーカーとアーチの光\n\n主体：\n20代の成人女性。全身をほぼ正面に立たせ、腰を画面右へ寄せて肩をわずかに逆へ傾ける。脚を左右に開き、顔は顎を少し上げる。\n\n人物・表情：\n細い顎の卵形顔、半ば細めた茶色の目、細い鼻、少し開いたピンクの唇。視線は下のカメラへ。肩までの明るい茶色の巻き髪と薄い前髪。毛先が外に流れる。明るい暖色ベージュの肌。広い柔らかな日光が脚と肩を照らし、顔の顎下に淡い影。\n\n服装・ポーズ：\n生成りの縦リブのワンピース水着。胸にカップの縫い目、首に回る幅のある紐、両腰の開きに金色リング。白いくしゅっとした靴下と厚底スニーカー、細いネックレスと輪ピアス。両肘を曲げ、両手の指を腰から腿の付け根へ下向きに添える。画面左の脚を斜め左手前へ伸ばし、右脚はほぼ直立で、両足を床につく。\n\n背景・光：\n背景は淡い壁と大きな白いアーチ。右奥に細い枝葉の鉢植え一つ。床と壁に斜めの窓光の帯、左側に広い空いた壁。\n\n構図・カメラ：\n低めの正面から縦全身で見上げる。靴を下端に入れ脚が長く見え、頭は上中部、左右に広い白壁の余白。\n\n質感・スタイル：\n白と生成りの淡い室内写真。リブと靴の厚いソールを描き、肌の光はなめらかで影の境界は柔らかい。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/vaing6zh-full-body-shot-white-swimsuit-platform-sneakers-arched-room"
  },
  {
    "id": "fashion_4",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "动漫角色转译法式田园少女抱白兔杂志封面",
    "titleEn": "Anime Girls as French Countryside Bunny Cover",
    "prompt": "【角色】，明确成年真人 Cos，保留角色标志性发型、发色、瞳色、面部辨识特征与核心身份配饰，将角色转译为20世纪60年代法国乡村少女时装杂志封面。\n\nFrench Pastoral Editorial × 1960s Fashion Photography × Romantic Lolita × Japanese Vintage Portrait × Analog Film Aesthetic。\n\n3:4竖版，近距离半身肖像，人物位于画面中央偏右，身体略微侧转，头部轻轻向左倾斜，下巴靠近怀中一只真实的雪白长毛兔。\n\n人物双臂自然环抱白兔，一只手托住白兔身体，另一只手轻轻抚摸兔子的耳朵。白兔的一只耳朵自然竖起，另一只耳朵向侧面垂落，柔软的白色绒毛与人物脸颊轻轻接触。\n\n人物没有明显微笑，双眼安静地望向镜头，表情温柔、疏离，带有轻微的不真实感。\n\n角色穿着低饱和薄荷绿色复古连衣裙，蓬松短袖、奶油白色刺绣翻领、细密蕾丝花边与珍珠纽扣。头发两侧系着宽大的浅绿色丝绸缎带，缎带末端自然垂落至肩膀。\n\n根据角色原设调整发饰、刺绣图案与局部配色，保留角色身份辨识度。\n\n真实成年女性五官，韩系不完美美女，自然皮肤纹理，柔和象牙白肤色，淡杏粉色腮红，浅棕眼线，清晰纤长的睫毛，略微干燥的玫瑰豆沙色嘴唇。\n\n背景为略带灰度的浅鼠尾草绿色摄影棚背景，左侧窗户投射柔和自然光，白兔绒毛边缘形成细腻的柔光轮廓。\n\n整体采用低对比度褪色胶片调色，薄荷绿、象牙白、淡杏粉、浅灰褐与少量角色代表色构成限制性色盘。\n\n均匀明显的粗颗粒胶片噪点，轻微失焦边缘，旧纸张纤维、细小印刷网点与轻微油墨褪色。人物眼睛与白兔绒毛保持清晰。\n\n画面左上角加入大号深橄榄绿色高对比度衬线标题“Le Lapin”，字母之间保持优雅间距，部分字母与兔耳形成自然遮挡。\n\n整体视觉：法式田园杂志 × 雪白长毛兔 × 薄荷绿缎带 × 古董蕾丝 × 安静洋娃娃 × 褪色胶片印刷。\n\n右下角极小手写签名“ChenLin”，末尾一个青金石蓝小圆点。除主标题与签名外无其他文字，单张完整杂志封面，禁止拼图、宫格与分屏。\n\n角色池：甘雨、芙宁娜、珊瑚宫心海、妮露、罗宾、爱莉希雅、丽塔、亚丝娜。\n每次随机选择一名角色，禁止混合不同角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/q25bhe8e-anime-girls-as-french-countryside-bunny-cover"
  },
  {
    "id": "fashion_5",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "七十年代法式花卉杂志封面角色写真",
    "titleEn": "1970s French Floral Magazine Cover Portrait",
    "prompt": "【角色】，明确成年真人 Cos，保留角色最具辨识度的发型、发色、瞳色、面部结构与关键身份配饰，将角色转译为1970年代法国浪漫主义花卉时装杂志封面。\n\n1970s French Romantic Editorial × Floral Surrealism × Vintage Botanical Photography × Japanese Dreamy Portrait × Faded Color Negative。\n\n3:4竖版，近距离正面半身肖像，人物居中，头部位于画面上方三分之一处，身体大部分被一束尺寸夸张的真实鲜花遮挡。\n\n人物双臂从下方环抱一束巨大而蓬松的复古花束，花束宽度接近整个画面，向左右两侧自然溢出画框。\n\n花束由奶油白色牡丹、浅粉玫瑰、褪色康乃馨、淡紫色香豌豆花与灰绿色枝叶构成，花朵大小不一，部分花瓣已经轻微卷曲。\n\n一朵巨大的浅粉色牡丹恰好遮挡人物一侧眼睛，另一只眼睛从花朵之间的空隙安静地凝视镜头。人物下巴轻轻陷入柔软花瓣之中，鼻尖与嘴唇若隐若现。\n\n人物穿着奶油白色复古欧根纱连衣裙，具有蓬松袖口、细密花卉刺绣与半透明层叠领口，头发中零散插着几朵与花束相同的小花。\n\n真实成年女性面容，柔和而具有自然瑕疵的五官，保留皮肤毛孔与细小绒毛，大面积淡粉色腮红，湿润眼睛，浅玫瑰色嘴唇，神情安静、浪漫，略带忧郁。\n\n背景为纯净的褪色灰蓝色摄影棚背景，人物与花束使用大面积正面柔光，花瓣边缘形成细腻透光效果。\n\n采用灰蓝色、奶油白、褪色玫瑰粉、丁香紫与灰绿色调色，降低整体饱和度，保留少量角色原设代表色。\n\n模拟1970年代彩色胶片，明显粗颗粒噪点，柔焦镜片产生轻微高光扩散，边缘细节自然模糊，旧杂志纸张纤维与油墨颗粒清晰可见。\n\n画面顶部加入巨大低饱和紫红色衬线标题“Les Fleurs”，人物头顶发丝与少量花枝自然遮挡字母边缘。\n\n整体视觉：巨大花束 × 单眼露出 × 法式浪漫主义 × 褪色花卉 × 柔焦肌肤 × 古董彩色杂志。\n\n右下角极小手写签名“ChenLin”，末尾一个青金石蓝小圆点。除主标题与签名外无其他文字，单张完整杂志封面，禁止拼图、宫格与分屏。\n\n角色池：妮露、甘雨、珊瑚宫心海、八重神子、罗宾、阮·梅、爱莉希雅、姬子、薇尔莉特。\n每次随机选择一名角色，禁止混合不同角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/mq2muv33-1970s-french-floral-magazine-cover-portrait"
  },
  {
    "id": "fashion_6",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "超现实天体魅力时尚肖像",
    "titleEn": "Surreal Celestial Glamour Fashion Portrait",
    "prompt": "\"your subject here\" Surreal celestial glamour photography, extravagant cosmic dreamcore aesthetic, retro-futuristic luxury fashion editorial, uncanny photorealistic character design, intricate tactile surface textures, opulent diamond-encrusted accessories, luminous polished gold, hypnotic four-point starburst reflections, scattered prismatic rainbow sparkles, radiant magenta and amethyst nebula background, deep aubergine shadows, champagne-gold highlights, soft lavender illumination, ethereal atmospheric haze, intense optical bloom, dreamy halation, subtle chromatic aberration, pronounced analog film grain, delicate film scratches, slightly faded photographic contrast, intimate upper-body portrait composition, single dominant character, otherworldly decadent atmosphere, no illustration, no cartoon, no text, no logos, no watermark --v 9",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/dwwusz66-surreal-celestial-glamour-fashion-portrait"
  },
  {
    "id": "fashion_7",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "超现实复古未来风夏日时尚人像，霓虹棕榈",
    "titleEn": "Surreal retro-futuristic summer fashion portrait with neon palms",
    "prompt": "surreal luxury summer fashion campaign, 25-year-old East Asian beautiful female idol, naturally refined facial features, short black bob hair, wearing a glossy lime green couture dress and oversized silver accessories, standing among neon tropical palm trees beneath a colossal metallic sun, saturated pink sky, three-quarter portrait, harsh midday sunlight, deep shadows, analog film grain, retro-futuristic fashion photography, psychedelic color blocking",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/uzsxjy6m-surreal-retro-futuristic-summer-fashion-portrait-with-neon-palms"
  },
  {
    "id": "fashion_8",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "午后光线下穿香槟色缎面迷你裙坐着的女性照片",
    "titleEn": "Woman in champagne satin mini dress, afternoon light",
    "prompt": "主題：\n午後のサテンと伏せた目\n\n主体：\n20代の成人女性。編みラグ上で両脚を折り、腰を画面右へ寄せ、胴は画面左へ斜めに向け、顔をうつむけて画面右の肩側へ傾けた座り姿。上体は少し前へ丸まる。\n\n人物・表情：\n小さな顎の卵形顔、目を伏せて睫毛が見え、閉じたピンクの唇で静かな表情。肩までの茶色い波打つ髪、薄い前髪と左上に金茶の光。暖かな明るいベージュの肌。左からの低い日光で肩と腕が金色寄りに光り、顔の片側は柔らかな影。\n\n服装・ポーズ：\nシャンパン色の艶の強い細紐ミニドレス。深いV首、脇にリングでまとまる開き、腰から腿に高いスリット。小さな雫形のペンダント。両腕を腹前で交差し、手前の前腕は水平に腰へ、もう一方の手は画面右のスリット上の布を軽くつまむ。両膝を床へ曲げて前後にずらし、裸足を身体右奥に畳む。\n\n背景・光：\n後ろは無地のベージュ壁で左上に葉影。左下に籐の丸いスツール、右に小卓と透明な花瓶、白い花枝、右端に薄い白布。\n\n構図・カメラ：\nやや高い位置の斜め正面から縦のほぼ全身座像。頭上の余白は小さく、膝と畳んだ足まで。胴の右側面も見える。\n\n質感・スタイル：\n全体に暖かい午後の低コントラスト写真。サテンの白い反射と折れ皺、籐とラグの繊維、滑らかな肌。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/8x8ksjxu-woman-in-champagne-satin-mini-dress-afternoon-light"
  },
  {
    "id": "fashion_9",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "暗夜水面反光的高级时尚人像写真",
    "titleEn": "High-Fashion Water-Reflection Portrait",
    "prompt": "超写实真人东亚成年女性高级时尚写真摄影，竖版3:4构图，近距离正面拍摄，低机位平视，人物居中，具有明显的纵深透视关系。\n\n模特双膝触地，双手撑地，双臂自然伸直，上半身向前俯倾，背部基本与地面平行。大腿根部自然靠拢，双膝略微分开，保持自然的身体姿态。头部自然向前，下巴微微内收，不抬下巴，不仰头。\n\n画面上缘裁切至眼睛下方，不露眼睛，完整保留鼻子、嘴唇及下颌轮廓。模特身材高挑纤细，比例自然匀称，及腰夸张大波浪卷发，发量浓密蓬松，发丝沿脸颊及双肩自然向下垂落。身穿米白色修身细肩带针织背心，搭配同色系修身短裤。\n\n昏暗室内背景，画面底部设有浅层水面，水面反射光自下而上照射人体，在肌肤与衣物表面形成自然流动的水波光纹，照亮下颌、颈部及身体前侧，人物上方与背景保持昏暗。强烈明暗对比，细腻真实的肌肤纹理，浅景深，电影级光影，高级商业人像摄影质感。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/4azwvvr8-high-fashion-water-reflection-portrait"
  },
  {
    "id": "fashion_10",
    "catId": "fashion",
    "kind": "character",
    "titleZh": "格子窗房间里穿棕色裹身连衣裙的女性时尚写真",
    "titleEn": "Fashion Photo: Woman in Brown Wrap Dress, Lattice Window",
    "prompt": "主題：\n格子窓と茶色の巻きドレス\n\n主体：\n20代の成人女性。体を画面左の台へ傾けて腰を右へ送り、頭を右に回して横を見る。肩から腰の斜線が際立つ。\n\n人物・表情：\n横へ向く目は前髪の下にあり、細い鼻、軽く結んだ桃色の唇、すっとした顎を横から見せる。茶の長い波打つ髪を画面左の肩前に流し、額の細い毛は目の脇へ逃がす。顔と脚に温かい淡色の光。鼻筋だけが明るく、横を向いた頬に緩い影が回る。\n\n服装・ポーズ：\nこげ茶の細いリブのラップミニドレス。深いＶ、広がる長袖、腰の横に大きな銀色のリングと長く垂れる共布。画面左で指を広げ木の台を押し、反対の腕は右下へ伸ばして指先を端にのぞかせる。太腿を寄せて斜めに立つ。\n\n背景・光：\n手前左の木の台が腰の高さを横切り、背後は粗い石色の壁、黒い格子窓。右奥に金属の椅子と丸卓、床に窓光。\n\n構図・カメラ：\n上体の高さのやや斜め正面から、頭頂から太腿までを縦に収め、左の支え手と右に下がる長いドレープを枠内に入れる。\n\n質感・スタイル：\n窓の明るい四角と鈍い室内の階調の中で、細リブの皺、木目と銀のリングの反射を残す。",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ew5ujnxi-fashion-photo-woman-in-brown-wrap-dress-lattice-window"
  },
  {
    "id": "anime_1",
    "catId": "anime",
    "kind": "character",
    "titleZh": "窗纸剪影与影子剧场风格的动漫女主角夜景",
    "titleEn": "Anime Heroine Silhouette in Paper Window at Night",
    "prompt": "動漫遊戲成年女主角 × Window Silhouette 窗戶剪影 × Shadow Theatre 影子劇場 × Cinematic Storytelling 電影敘事。\n\n每張獨立抽取一位不同的成年動漫遊戲女主角。\n\n根據角色的身份、背景世界、地域文化與生活習慣，自由設計具有地方特色的夜間建築、窗戶形制、室內光源及周圍環境。\n\n以一扇具有藝術美感的窗戶作為主要視覺框景，透過半透明窗紙、磨砂玻璃或其他透光介質，呈現高度抽象的人體藝術剪影。\n\n剪影保留具有角色辨識度的髮型、側臉及自然流暢的人體外輪廓，不帶服飾線條，內部保持純暗色。\n\n根據人物性格自由構思具有生活氣息或敘事趣味的活動與姿態。\n\n在窗戶之外的前景自然陳列角色最具辨識度的經典服飾、標誌性配件及專屬道具，使物件與窗內剪影共同暗示人物身份及正在發生的事件。\n\n自由設計觀察視角、窗戶尺度、光影關係與色盤，利用室內外明暗反差、建築框景及敘事留白，營造含蓄、神秘而富有生活詩意的電影畫面。\n\n9:16 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=3",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/6zmtjgwt-anime-heroine-silhouette-in-paper-window-at-night"
  },
  {
    "id": "anime_2",
    "catId": "anime",
    "kind": "character",
    "titleZh": "动漫女主角蛋白质丝带雕塑人像",
    "titleEn": "Anime Heroine Protein Ribbon Sculpture Portrait",
    "prompt": "動漫遊戲女主角 × Protein Ribbon Art 蛋白質絲帶藝術 × Biomorphic Sculpture 生物形態雕塑。\n\n每張獨立抽取一位不同的成年動漫遊戲女主角，提取具有辨識度的髮型、面部輪廓及衣裝形態。\n\n以連續的立體絲帶、螺旋、摺疊片層與柔性環狀結構構建人物肖像，使不同結構在空間中自然彎曲、穿插及聚合，形成具有分子摺疊美感的有機雕塑。\n\n根據角色代表色自由設計有限色盤、雕塑姿態及構圖，利用絲帶的曲面、厚度、遮擋與投影呈現精緻的立體結構。\n\n兼具分子結構可視化的秩序感與當代抽象雕塑的藝術美感。\n\n2:3 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=3",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/vwfw2gtc-anime-heroine-protein-ribbon-sculpture-portrait"
  },
  {
    "id": "anime_3",
    "catId": "anime",
    "kind": "character",
    "titleZh": "珀耳塞福涅女神酒红丝绒长裙石质王座暗调写真",
    "titleEn": "Persephone in Burgundy Velvet Gown on Dark Stone Throne",
    "prompt": "【角色】，明确成年的女性角色 Cos，高质量真人化神话摄影。保留角色标志性发型、发色、瞳色与身份饰品，将角色重新诠释为掌管春天与冥界的珀耳塞福涅女神。\n\nPersephone × Underworld Queen × Dark Romanticism × Pomegranate Symbolism × Baroque Chiaroscuro × Luxury Fashion Editorial。\n\n9:16竖版，近距离半身至腰臀构图，人物侧坐在一张黑色石质王座的扶手边缘，摄影机位于人物正前方略偏高的位置，轻微向下俯拍。\n\n人物身体向画面一侧倾斜，一只手向后撑住王座边缘，手肘保持自然弯曲，上半身略微后仰，肩膀与腰部形成优雅的反向扭转。\n\n另一只手托着一枚自然裂开的深红色石榴，将其停留在锁骨下方。几颗晶莹剔透的石榴籽从果实中脱落，散落在黑色裙摆与石质座椅上。\n\n人物低头注视手中的果实，眼睛半垂，嘴角没有明显表情，带有冷静、克制与轻微危险感。\n\n角色穿着深酒红色丝绒希腊式长裙，面料在腰部形成不对称包裹结构，完整覆盖身体。黑色半透明披帛从肩部垂落至手臂后方，与厚重丝绒形成明显材质对比。\n\n腰间佩戴古金色石榴枝叶造型腰饰，头顶是一圈纤细的暗金色枯枝王冠，点缀少量深红石榴石。\n\n背景为深灰黑色地下神殿，模糊的石柱逐渐消失在黑暗之中，远处地面盛开几朵低饱和白色水仙花。\n\n画面采用强烈但柔和的单侧明暗法，一束暖色天光从画面左上方照亮人物半张面部、锁骨、手指与腰腹轮廓，其余区域沉入具有细节的深色阴影。\n\n整体色彩限制在黑曜石黑、深酒红、石榴红、古董金与暖白色，石榴籽是画面唯一明显的高饱和视觉焦点。\n\n数字中画幅摄影，真实丝绒吸光质感，细腻皮肤纹理，轻微胶片颗粒，古典油画与高级珠宝广告结合的视觉效果。\n\n右下角极小暗金色手写签名“ChenLin”，无其他文字。\n\n每张独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\n角色池：卡芙卡、黑天鹅、黄泉、雷电将军、艾达·王、约尔、八重神子、波雅·汉库克、克洛琳德。每次随机选择一名成年角色，不混合角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/sn8wkbhd-persephone-in-burgundy-velvet-gown-on-dark-stone-throne"
  },
  {
    "id": "anime_4",
    "catId": "anime",
    "kind": "character",
    "titleZh": "瓦蕾莎韩漫风午后慵懒侧卧海报",
    "titleEn": "Varesa Lazy Afternoon Side-Lying Korean Manhwa Poster",
    "prompt": "角色：【瓦蕾莎】\n\n【横向的休息时间】\n画一张16:9横版成人韩漫风时装海报。画面带明亮的午后倦意，精致墨线勾住人物，大片柔和色面与轻薄渐变完成上色，丝袜与缎面只有一两道细亮光。一个年轻漂亮的成年女性横向侧卧，构成整张海报最长的一条曲线。\n\n【角色和穿搭】\n该角色呈现为二十多岁的成年女性，保留原有发色发型、瞳色、五官辨识和代表性饰件；若有特殊耳朵或角，依原设画出。她穿胸下收腰的修身短Polo，小翻领的边缘有细滚边，领口自然打开，针织下摆停在腰线上方；配一条缎面斜叠迷你裙，偏心裙片在侧卧时形成一小道柔软弧线。腿上是依角色浅色调推导的半透明丝袜，透出轻微肤色，配低跟细带玛丽珍。上身偏清爽、裙子略深，鞋面用原角色强调色点亮，整套有轻巧的成年学院时装感。\n\n【平侧全身】\n该角色侧卧在一张长沙发上，身体自然伸展，腰际有轻微内收，脚踝随放松姿态延续长腿线条。她的脸稍微朝向观者，眼睛半睁，神情像已经决定再多赖一会儿。观看位置与软榻表面接近齐平，从正侧面稍靠前处完整看见发顶到鞋尖；头与双脚处在相近距离，以舒展的横向轮廓取胜。胸腰起伏、裙片顺着臀侧的弧线和腿到脚背的延伸都清楚可读，软榻稳稳托着肩胯。\n\n【懒散的排字节奏】\n“OFF DUTY”用宽阔、厚实的斜体铺成两大行，横贯背景，角色与软榻压在字前；行间空隙恰好让她的腰线经过，整齐的文字被慵懒的人物打断。最右一列小字排“DO NOTHING. LOOK GOOD.”，左侧用小型方块标出“STATUS: UNAVAILABLE”。背景只留角色淡色与温白的上下分区，软榻是一条低矮色带。@0xkyne接在底部短横线上，整张保留宽阔、轻松的阅读节奏。",
    "lang": "zh",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/b87sr745-varesa-lazy-afternoon-side-lying-korean-manhwa-poster"
  },
  {
    "id": "anime_5",
    "catId": "anime",
    "kind": "character",
    "titleZh": "无描边半透明曲面角色全身海报",
    "titleEn": "Translucent No-Outline Curved Character Poster",
    "prompt": "【角色】，保留最具辨识度的发型剪影、五官特征、服饰轮廓、代表色与核心配饰，用圆形、椭圆、扇形与自由曲面重新构建人物。将头发、身体与服饰归纳为少量柔软饱满的大色块，通过嵌套、穿插与共享边界连成完整轮廓。五官只用少量弧线、圆点与留白表现，姿态根据角色气质设计。\n\n采用无描边造型。每个大色块各有一层柔和渐变，相邻曲面半透明叠合，交叠处形成自然的混合色。局部加入珍珠母贝般的幻彩微光与细腻磨砂感，保持轻盈的平面插画质感。\n\n从原设提取 3–5 种颜色，背景取与主体有明度反差的协调浅色。9:16 竖版全身海报，头部与脚部完整入画，保留适度留白。微型 V 形猫耳藏在曲面交界处，右下角极小手写「voxCAT」，旁边一枚青金石蓝小圆点。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/jd4ng2bj-translucent-no-outline-curved-character-poster"
  },
  {
    "id": "anime_6",
    "catId": "anime",
    "kind": "character",
    "titleZh": "蛋彩细排线甘雨侧身倒悬花束插画",
    "titleEn": "Ganyu with Inverted Bouquet, Egg Tempera Hatching",
    "prompt": "角色：甘雨\n\n【画材与长形构图】\n9:16竖版现代日系2D时装艺术插画，用蛋彩的细小干笔排线反复叠染，保留象牙色底板的温润纹理。画面从人物侧后方平视，取头部至大腿上段。该角色位于右侧，脸以清楚的侧面进入上部；一束倒悬的长花束从她肩头垂到画面底边，花与人物构成两条疏密不同的长线。左侧大片底色敞开，整幅只绘人物和这一束花。\n\n【身份与肩背造型】\n将该角色画为二十多岁的精致成年女性，保留其发型、发色、瞳色与关键辨识配饰；若有非人类特征则依原设呈现。她纤细高挑，腰线收得漂亮，穿角色色的露肩针织短上衣和高腰缎面A字短裙，肩部用一条很细的学院领带式飘带连接领口。后背衣缘、肩胛到细腰的转折清晰，脸部甜美而有本人的气质。\n\n【动作与花瀑】\n她把扎好的花束倒拎在靠近观看者的肩上，单手在肩头握住花茎，花朵沿背侧向下悬落。头微微低向肩旁的一朵花，嘴角有一点忍不住的笑。花束用饱满的绣球花簇与较大、疏开的重瓣大丽花组成，上端花茎细，下端花头逐渐丰盛，末端越出画幅。人物的脸、颈部与腰侧在花束外清楚露出。\n\n【排线与用色】\n花瓣的薄厚、肌肤的柔润和缎裙的光泽都由细密排线叠出，笔画顺着各自的表面生长。以该角色的核心色确定花束主色，花心与衣饰用原设辅助色提亮，叶片压成少量暗色，底板维持明净的暖白。面部最细，花朵越接近下缘越放松，让细腻的人物从松开的花色里浮出来。完成一幅无字、温柔而鲜亮的当代时装画。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/hnqgv7u2-ganyu-with-inverted-bouquet-egg-tempera-hatching"
  },
  {
    "id": "anime_7",
    "catId": "anime",
    "kind": "character",
    "titleZh": "动漫角色融入折纸山河的浮雕纸艺海报",
    "titleEn": "Origami Relief Poster: Anime Characters in Paper Mountains",
    "prompt": "動漫遊戲角色 × Origami Art 摺紙藝術 × Color Field Painting 色域繪畫 × Relief Sculpture 浮雕藝術。\n\n每張獨立抽取一位不同的成年動漫遊戲角色，保留角色具有辨識度的外貌、衣裝輪廓及象徵元素。\n\n根據角色的個人氣質與象徵意象，自由選擇一種自然景觀。\n\n利用大幅染色藝術紙的摺疊、隆起、凹陷與交疊，構成山脈、雲海、沙丘、冰川、海浪或其他具有空間感的抽象世界。\n\n人物以與紙面工藝相容的藝術形式融入景觀，其衣裝輪廓、動作及所在位置與紙張的摺疊結構形成有趣的視覺關係。\n\n保留紙張真實的厚度、纖維、切邊及摺痕，利用自然光影呈現大面積色域的立體層次。\n\n自由構思人物比例、景觀結構、觀看角度與色彩組合，以簡潔而富有表現力的構圖呈現紙藝世界的宏大尺度。\n\n2:3 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=6",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/8rcbj99r-origami-relief-poster-anime-characters-in-paper-mountains"
  },
  {
    "id": "anime_8",
    "catId": "anime",
    "kind": "character",
    "titleZh": "达芙妮化月桂树的神话概念人像",
    "titleEn": "Daphne Turning into Laurel: Myth Portrait",
    "prompt": "【角色】，明确成年的女性角色 Cos，高质量真人化神话概念摄影。保留角色最具辨识度的发型、发色、面部结构与身份配饰，将角色融入古希腊神话中达芙妮逐渐化为月桂树的瞬间。\n\nDaphne Metamorphosis × Botanical Surrealism × Baroque Sculpture × Organic Couture × Mythological Photography。\n\n9:16竖版，近距离三分之二身构图，摄影机位于人物正面略偏侧方的位置，轻微仰视，人物从画面左下方向右上方舒展。\n\n人物双臂向头顶上方伸展，一侧手臂完全伸直，另一侧手肘轻微弯曲，五指自然张开，仿佛正在迎接某种缓慢发生的变化。\n\n身体重心向一侧移动，骨盆轻微向前，上半身向后方与侧面舒展，腰腹形成一条流畅而充满张力的弧线。\n\n人物头部向上转动，视线追随逐渐生长出枝叶的指尖，眉头轻微抬起，神情混合惊讶、宁静与释然。\n\n角色手指末端逐渐延伸为纤细的月桂枝条，手腕与前臂被柔软藤蔓轻轻环绕，肩部与发丝之间生长出少量真实的嫩绿色叶片。\n\n身体植物化过程采用细腻、优雅、无创伤的超现实表现，皮肤与树皮之间形成类似高级浮雕的自然材质过渡。\n\n服装由浅橄榄绿色丝绸、象牙色亚麻与薄纱构成，完整覆盖身体，面料在腰间被天然藤蔓形金属腰饰轻轻束起，褶皱沿腰部旋转方向展开。\n\n背景为极简浅灰色古希腊庭院，一面带有细微裂纹与苔藓的石墙，地面散落少量月桂叶。\n\n柔和的自然天光穿过上方枝叶，在人物面部、锁骨、手臂与腰腹形成细碎植物投影。\n\n色彩限制在鼠尾草绿、象牙白、浅橄榄色、干燥木色与低饱和古金色。真实成年女性面容，自然皮肤纹理，数字中画幅摄影，古典雕塑般的空间塑形与现代时装摄影质感。\n\n右下角极小手写签名“ChenLin”，无其他文字。\n\n每张独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\n角色池：阮·梅、闲云、琴、丽莎、妮露、爱莉希雅、罗宾、八重神子、艾梅莉埃。每次随机选择一名成年角色，不混合角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/fr2v45av-daphne-turning-into-laurel-myth-portrait"
  },
  {
    "id": "anime_9",
    "catId": "anime",
    "kind": "character",
    "titleZh": "沙漏礼服时间循环主题欧美扁平角色海报",
    "titleEn": "Hourglass Dress Time-Loop Flat Character Poster",
    "prompt": "【角色】，保留标志性发型、发色、瞳色、服饰结构、代表色与核心身份配饰，转译为时间不断流动与循环的超现实迷幻欧美扁平角色海报。\n\nTemporal Surrealism × Hourglass Geometry × Psychedelic Pop Art × Western Flat Cartoon × Retro Futurism。\n\n9:16竖版，正面三分之二身构图，人物居中，整体轮廓具有清晰的沙漏形几何结构，圆润的头部、舒展的肩膀、修长的双臂与向外展开的裙摆。\n\n角色头发向上方扩散形成一个巨大的半圆形时间穹顶，内部漂浮着清晨的太阳、刚刚萌芽的植物、微型钟表、尚未绽放的花朵与彩色星球。\n\n人物腰部成为整个视觉结构最纤细的连接区域，服装中央通过平面镂空设计形成一个小巧的沙漏通道。\n\n大量金黄色的时间颗粒从上方缓慢流下，经过腰部的狭窄通道，在下方裙摆内部重新堆积成一片波浪形沙丘。\n\n裙摆内部呈现与上方不同的时间状态，出现夕阳、盛开的花朵、成熟果实、弯月与进入夜晚的微型城市。\n\n角色一只手轻轻拨动悬浮在面部旁边的巨大钟表指针，另一只手托住从沙漏中溢出的金色颗粒。\n\n几条柔软的彩色时间轨道从裙摆向外延伸，绕过人物双臂与头部，重新回到上方穹顶，形成循环往复的视觉结构。\n\n部分钟表具有融化般的波浪轮廓，指针自然延伸为花枝与星轨。钟面使用简洁刻度，避免复杂数字与文字。\n\n上半部分采用黎明般的浅蓝、奶油黄与蜜桃粉，下半部分采用落日橙、玫红、深紫与午夜蓝，流动的时间颗粒使用高亮金黄色。\n\n纯色平涂，圆润几何边界，少量颗粒质感与微弱渐变光晕，始终保持人物完整面部与清晰可辨的身体外轮廓。\n\n右下角极小手写感“ChenLin”签名与青金石蓝小圆点。\n\n角色池（随机选择一名）：雷电将军、芙宁娜、钟表主题黑天鹅、黄泉、阮·梅、姬子、卡芙卡、爱莉希雅。\n\n每次仅选择一名角色，不混合不同角色特征。独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/68h3xfc5-hourglass-dress-time-loop-flat-character-poster"
  },
  {
    "id": "anime_10",
    "catId": "anime",
    "kind": "character",
    "titleZh": "抽象光環光暈 抽象光環 趣味動漫角色藝術創作",
    "titleEn": "Anime Characters with Abstract Glowing Halos",
    "prompt": "抽象光環光暈\n\n😇 GPT image 2.6 Prompt:\n\n動漫遊戲女角色 × Abstract Optical Halo 抽象光環 × Non-uniform Bloom 非均勻光暈 × Minimalism 極簡主義。\n\n每張獨立抽取一位不同作品中的成年動漫遊戲女角色，保留具有辨識度的外貌、髮型、衣裝及個人氣質。\n\n根據角色的代表色、象徵意象及人物輪廓，自由選擇與其氣質相契合的藝術表現方式，設計具有細膩色階變化的深色漸層背景與一個巨大的中空光環。\n\n同一圈光沿圓周連續改變亮度、寬度、色彩及邊緣清晰度。局部呈現極薄而銳利的高亮光弧，逐漸擴寬為具有細膩色階的柔和光帶，部分光弧完全失去可辨識的線狀光芯，化為寬闊而朦朧的散射光域，自然融入背景。\n\n根據人物的形態、動勢與光環的空間關係，自由構思遮擋、穿插、裁切、尺度對比及負空間，使人物與光環共同形成具有視覺張力的藝術構圖。\n\n自由選擇人物姿態、神情、景別、觀看角度及光環位置，讓人物的藝術質感與光環的成像特徵相互呼應。\n\n極簡構圖，大面積留白，純淨平滑的色彩過渡，鮮明而富有節奏的明暗關係，具有成熟的藝術設計感與光學美感。\n\n沒有額外文字、標誌、粒子、星空或多餘光環。\n\n9:16 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=6",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/wf3wchz5-anime-characters-with-abstract-glowing-halos"
  },
  {
    "id": "guofeng_1",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "宋制汉服少女温泉品茶写真",
    "titleEn": "Song-Style Hanfu Girls' Hot Spring Tea Portrait",
    "prompt": "【角色】，成年真人古风 Cos，完整保留人物标志性发型、发色和关键身份配饰。身穿淡藕粉色宋制汉服，外搭轻柔半透明披帛，颈肩处点缀柔软白色短绒毛领，长发以玉簪松松挽起。\n\n清晨的山间温泉庭院，角色坐在池畔干燥的青石台阶上，身后温泉水汽缓缓升起。她微微侧身，双手捧着一只冒热气的白瓷茶盏，刚喝一口便被烫得轻轻抿唇，眯起眼睛。\n\n自然白皙肌肤，眼尾淡粉晕染，鼻尖微红，柔和蜜桃唇妆。清晨逆光穿过朦胧水汽，背景竹林与温泉轻微虚化，3:4 竖幅半身近景，真实 iPhone 人像摄影，柔和自然。\n\n角色池： 八重神子、姬子、甘雨、雷电将军、妮露、阮·梅。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/r7vfrq2p-song-style-hanfu-girls-hot-spring-tea-portrait"
  },
  {
    "id": "guofeng_2",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "复古古装剧风宫廷美人柔光特写",
    "titleEn": "Retro Palace Drama Beauty Soft-Light Close-Up",
    "prompt": "Retro Chinese Palace Beauty × Soft Porcelain Glamour × Sparkling Jewelry Photography\n\n复古中式宫廷美人摄影，华丽高耸的乌黑盘发，饱满而精致的发髻轮廓，细密金属花丝头饰、晶莹宝石、长流苏耳环与小巧额心珠饰。\n\n暖白粉瓷肌，柔和而均匀的面部光线，细腻的灰紫粉眼影、纤长眼线与分明睫毛，低饱和玫瑰腮红，饱满的玫瑰红镜面唇。\n\n极近距离头肩特写，正面微侧，目光温柔凝视镜头，嘴角轻微上扬，手部优雅抬至面部旁侧，细长指甲与华丽戒指形成精致装饰。\n\n明亮正面柔光，乳白泛光与柔和阴影过渡，宝石表面出现高亮十字星芒。乌黑发色与明亮肌肤形成强烈明度对比，淡翡翠绿背景柔和虚化，画面带有复古古装电视剧美人特写的温润、华丽与朦胧气质。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/nf2fngqk-retro-palace-drama-beauty-soft-light-close-up"
  },
  {
    "id": "guofeng_3",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "自定义色彩的电影感静帧",
    "titleEn": "Cinematic Movie Still with Custom Color Palette",
    "prompt": "Cinematic movie still of [Your subject, scene and camera angle], mysterious and gloomy atmosphere, desaturated [Primary color] and [Secondary color] tones, [Shadow color] shadows, muted [Highlight color] highlights, soft diffused natural lighting, realistic volumetric shadows, ultra-photorealistic style, shot using an ARRI Alexa Mini camera, sophisticated cinematic color grading, subtle film grain, intricate environmental details, realistic material textures, atmospheric depth, immersive composition, premium feature-film cinematography",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/spf9ibam-cinematic-movie-still-with-custom-color-palette"
  },
  {
    "id": "guofeng_4",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "古典园林月洞门框中框电影剧照",
    "titleEn": "Classical Garden Moon Gate Frame-within-a-Frame Film Still",
    "prompt": "《走進大觀園》× Chinese Garden Framing 古典園林框景 × Frame within a Frame 框中框構圖 × Observational Cinema 觀察式電影攝影。\n\n以遊園者的視角，透過古典園林中的月洞門、花窗或廊門，偶然看見園中成年人物的日常生活。\n\n利用建築開口及不同距離的景物，自然形成具有縱深的框中框構圖。人物活動、神態、衣裝與園林環境根據所選情節自由構思。\n\n真實自然光下的古典園林，保留牆面的歲月痕跡、木構的材質變化、植物自然生長的狀態，以及符合觀看距離的影像細節。具有實地拍攝電影劇照的自然質感。\n\n根據畫面中的建築輪廓、人物關係及留白，獨立構思電影海報的文字內容、字體、色彩與排版方式，使平面設計與園林空間相互呼應。\n\n4:5 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=6",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/sk5jx56a-classical-garden-moon-gate-frame-within-a-frame-film-still"
  },
  {
    "id": "guofeng_5",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "红楼梦群芳夜宴工笔群像横版插画",
    "titleEn": "Dream of the Red Chamber: Gongbi Night Banquet Group Scene",
    "prompt": "《红楼梦·群芳夜宴》 × 《最后的晚餐》13人经典群像构图 × 仅借用横向群像结构 × 约1.9:1宽幅 × 画面左侧6人：妙玉、王熙凤、史湘云、探春、李纨、林黛玉 × 中央：贾宝玉 × 画面右侧6人：薛宝钗、迎春、惜春、平儿、袭人、晴雯 × 横向长桌宴席 × 清代宫廷工笔人物画\n\n说明：\n“《最后的晚餐》13人经典群像构图”仅借用其中央人物＋左右各6人＋横向长桌＋左右人物分组的构图关系。画面严格保持左6人、中央1人、右6人，共13人。贾宝玉位于画面正中央，林黛玉与薛宝钗分别紧邻贾宝玉两侧，其余人物按照提示词规定的顺序向画面两侧展开。13人全部清晰可见，不增减人物，不打乱左右顺序，不将人物分散到其他区域。人物沿长桌两侧形成完整横向群像。仅借用《最后的晚餐》的构图结构，故事、人物、服饰、场景与绘画语言均采用《红楼梦》的中国古典语境，不出现西方宗教人物或宗教元素。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/cgke7zze-dream-of-the-red-chamber-gongbi-night-banquet-group-scene"
  },
  {
    "id": "guofeng_6",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "古风绣坊里被丝线勾住发簪的汉服少女",
    "titleEn": "Hanfu Girl, Hairpin Caught by Silk in Workshop",
    "prompt": "【角色】，成年真人古风 Cos，完整保留角色标志性发型、发色、瞳色与关键身份配饰，韩系清甜成年女性面容，自然皮肤纹理。\n\n身穿浅藕粉色与奶白色拼接宋制汉服，衣领带有精细花卉刺绣，轻薄半透明披帛搭在肩头，发间佩戴银色蝴蝶流苏簪，珍珠耳坠自然垂落。\n\n午后古典中式绣坊，角色坐在摆满彩色丝线与绣绷的木桌前，正低头认真绣制一幅海棠花纹样。她抬头时，一根细长的粉色丝线意外勾住发簪流苏，她下意识停住动作，一只手扶住发簪，另一只手捏着丝线，小心翼翼地尝试解开。\n\n她微微歪头，眉心轻蹙，眼睛略带困惑地望向镜头，嘴唇轻轻抿起，露出有些无奈的表情。\n\n冷白透粉肌肤，横扫鼻梁的粉桃色腮红，细闪卧蚕，浅棕眼妆，水润玫瑰粉唇。左侧木格窗射入柔和午后阳光，彩色丝线形成细腻前景，背景刺绣屏风柔和虚化。\n\n9:16 竖版，中画幅近距离半身摄影，真实织物纤维、自然手部动作、柔和浅景深。\n\n【角色】随机选择：甘雨、妮露、罗宾、流萤、八重神子、阮·梅、琴、凝光。\n\n每次仅选择一名角色，不混合角色特征，每次选择不同角色。\n\n每张独立生成一张完整的9:16竖版单图，禁止拼图、多宫格、分屏或拼接海报。\n\n画面右下角增加小型艺术性手写文字\"ChenLin\"作为署名。\n生成5张单图，不要拼图。\n每张图独立随机选择，不继承上一张结果。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/mpfmhrhr-hanfu-girl-hairpin-caught-by-silk-in-workshop"
  },
  {
    "id": "guofeng_7",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "古风Cos夏夜观星台流星半身像",
    "titleEn": "Cos Girl At Ancient Observatory Summer Night Meteor",
    "prompt": "【角色】，成年真人古风 Cos，完整保留角色标志性发型、发色、瞳色与身份配饰，真实成年女性面容，自然皮肤细节。\n\n身穿深蓝色与银白色渐变轻纱汉服，外搭薄如蝉翼的半透明披帛，衣领点缀细碎银线星纹，发间佩戴银色月牙流苏发簪，珍珠耳饰轻轻垂落。饱满上围\n\n晴朗夏夜的古典中式观星台，角色站在高处的木质露台上，身旁摆放着一架精致的古代浑天仪，远处群山笼罩在深蓝色夜幕中。\n\n她原本微微低头调整浑天仪上的金属环，忽然发现天空中一道明亮流星划过。她下意识抬起头，一只手扶住仪器，另一只手轻轻捂住嘴巴，眼睛睁大，露出意外又惊喜的神情。\n\n冷白瓷肌，浅紫色眼影，细闪卧蚕，粉紫色腮红，柔雾玫瑰唇。柔和月光照亮面部轮廓，远处星空与浑天仪上的暖金色反射形成鲜明对比。\n\n9:16 竖版，低机位半身近景，24mm广角夜景摄影，真实人物皮肤，轻微夜间颗粒，深蓝色电影氛围，面部清晰对焦。\n\n【角色】随机选择：阮·梅、黑天鹅、黄泉、雷电将军、甘雨、申鹤、流萤、罗宾。\n\n每次仅选择一名角色，不混合角色特征，每次选择不同角色。\n\n每张独立生成一张完整的9:16竖版单图，禁止拼图、多宫格、分屏或拼接海报。\n\n画面右下角增加小型艺术性手写文字\"ChenLin\"作为署名。\n生成5张单图，不要拼图。\n每张图独立随机选择，不继承上一张结果。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/hs42wfg7-cos-girl-at-ancient-observatory-summer-night-meteor"
  },
  {
    "id": "guofeng_8",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "江南蓝染作坊里穿行的古风汉服人像",
    "titleEn": "Hanfu Figures Walking in a Jiangnan Indigo-Dye Workshop",
    "prompt": "【角色】，成年真人古风 Cos，完整保留角色经典发型、发色、瞳色与身份配饰，真实成年女性面容，自然细腻皮肤。\n\n身穿月白色与浅蓝色渐变宋制汉服，柔软交领，袖口带有精致云纹刺绣，银色流苏发簪，腰间系着细长浅青色丝绦。饱满上围\n\n江南古镇的传统蓝染作坊，庭院里悬挂着数十匹深浅不同的蓝色扎染布料，布面具有细腻白色蜡染纹样。角色正从布匹之间穿过，忽然一阵风吹来，一匹宽大的靛蓝色染布突然向她面前飘落。\n\n她下意识抬手挡住布料，另一只手轻轻拨开遮挡视线的蓝色布边，微微侧身从布匹间探出脸，眼睛惊讶地望向镜头，随后露出一点忍不住的笑意。\n\n冷白瓷肌，淡粉色眼下腮红，细长自然眼线，水润豆沙渐变唇。明亮晴日天空光穿透半透明蓝染织物，在人物脸颊投射柔和蓝色光影，背景木架与染缸虚化。\n\n9:16 竖版，镜头位于两匹染布之间，近距离侧面抓拍，真实手机摄影，层叠布料形成强烈空间纵深，真实织物飘动。\n\n【角色】随机选择：夜兰、申鹤、甘雨、雷电将军、黄泉、黑天鹅、阮·梅、琴。\n\n每次仅选择一名角色，不混合角色特征，每次选择不同角色。\n\n每张独立生成一张完整的9:16竖版单图，禁止拼图、多宫格、分屏或拼接海报。\n\n画面右下角增加小型艺术性手写文字\"ChenLin\"作为署名。\n生成5张单图，不要拼图。\n每张图独立随机选择，不继承上一张结果。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/v6n6vasx-hanfu-figures-walking-in-a-jiangnan-indigo-dye-workshop"
  },
  {
    "id": "guofeng_9",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "中国历代名妓宋式美学杂志人像",
    "titleEn": "Song-Style Editorial Portrait of a Chinese Courtesan",
    "prompt": "中國歷代名妓 × 極簡宋式美學 × Editorial Portrait Photography 雜誌人像攝影 × 性格化書法構圖 × 無意識女性魅力。\n\n每張獨立抽取一位中國歷史上有文獻記載的真實名妓，以成年時期進行藝術演繹，批次內人物不重複。\n\n依據人物所處時代的女性審美、服飾形制、妝髮、身份、性格、才情及人生經歷，塑造具有個人辨識度的五官、體態與氣質。\n\n結合人物性格及歷史背景，自由構思具有生活氣息的私密情境，營造曖昧、慵懶而含蓄香豔的氛圍。\n\n依人物特徵，自由捕捉成年女性自然流露的獨特魅力，透過五官神態、眼神、微表情、肌膚、體態、古典衣裝及自然肢體語言形成性格反差。保留真實肌膚紋理、自然碎髮、衣料垂墜與動態褶皺，避免刻意擺拍及媚態。\n\n以極簡宋式美學的清雅設色、簡素陳設、疏密關係、虛實留白及空間秩序組織畫面，保留人物所處時代的服飾與妝髮特徵。\n\n融合高級 Editorial 人像攝影，自由設計機位、景別、光影、色彩及敘事瞬間。真實攝影質感，乾淨色面，柔和明暗，克制修飾，低噪點。\n\n將人物姓名以性格化書法大字融入畫面構圖，依人物性格、才情及人生境遇，自由變化書體、筆勢、字形、墨色、大小及疏密。\n\n主文字整體尺度約占畫面長邊的三分之一至二分之一，以細仿宋小字呈現人物朝代、歷史身份及有可靠文獻依據的代表性詩詞或人物評語。\n\n依人物姿態、視線、衣裝輪廓、光影及空間留白，自由設計文字位置、排列方向與字級關係，使人物、書法與負空間共同構成具有古典文學氣韻與現代雜誌設計美感的視覺作品。\n\n2:3 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=12",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/e2e2hwfk-song-style-editorial-portrait-of-a-chinese-courtesan"
  },
  {
    "id": "guofeng_10",
    "catId": "guofeng",
    "kind": "character",
    "titleZh": "宋制汉服海棠园林古风人像写真",
    "titleEn": "Song Dynasty Hanfu Portrait in a Begonia Garden",
    "prompt": "【角色】，成年真人古风 Cos，完整保留角色经典发型、发色、瞳色与关键身份配饰，真实成年女性面容。\n\n身穿月白色与浅青色渐变宋制汉服，轻薄柔软的披帛自然搭在肩头，领口点缀细腻银线刺绣，发间佩戴银色莲花流苏簪。饱满上围\n\n春日古典园林的临水长廊，角色坐在木质栏杆旁，身后是一片平静的青绿色湖面，岸边盛开着浅粉色海棠花。\n\n她原本微微低头整理手中的一支海棠花，忽然一阵风吹来，几片花瓣落在发髻和额头上。\n\n她下意识抬手轻轻拨开额前花瓣，微微歪头，眼睛轻轻眯起，随后看向镜头露出浅浅的笑容。鬓边几缕长发随着微风自然飘动。\n\n冷白瓷肌，横扫鼻梁的淡粉腮红，红棕色眼妆，水润杏粉渐变唇。左前方明亮自然阳光照亮面部，青绿色湖面与粉色海棠形成柔和背景虚化，少量花瓣悬浮在画面前景。\n\n9:16 竖幅，近距离半身人像，略低机位自然拍摄，真实 iPhone 摄影，细腻皮肤纹理，具有温柔日常抓拍感。\n\n角色池： 甘雨、申鹤、妮露、罗宾、流萤、琴。\n\n画面右下角增加小型艺术性手写文字\"ChenLin\"作为署名。\n生成5张单图，不要拼图。\n每张图独立随机选择，不继承上一张结果。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/qvtuj37x-song-dynasty-hanfu-portrait-in-a-begonia-garden"
  },
  {
    "id": "product_1",
    "catId": "product",
    "kind": "prop",
    "titleZh": "指尖捏着的Q版手办微距照片",
    "titleEn": "Chibi Figurine Pinched Between Fingers Macro Photo",
    "prompt": "Transform the person/character/subject from the provided reference image into a tiny collectible 3D-printed mini figurine, in a cute chibi style. Keep the identity, outfit, colors, hairstyle, and key features of the reference recognizable.\n\nFigurine design:\n- Chibi proportions: very large round head (about half of the total height), tiny body, short stubby arms and legs, simplified rounded hands and feet\n- Big glossy anime-style eyes with highlights, small simple mouth, minimal facial details\n- Clothing simplified into a smooth one-piece shape, with the logo/symbol/print from the reference placed on the chest\n- Small accent piece on top of the head (like a tiny knob or button) in a contrasting color\n- Soft pastel color palette taken from the reference image, with two-tone color blocking\n- Matte PLA plastic finish, visible fine 3D-print layer lines, slightly imperfect handmade texture\n- HANDS: both hands are completely empty, plain smooth rounded mitten-shaped hands, relaxed and open at the sides of the body. Nothing is held, carried or attached anywhere. Ignore and remove every object from the reference image (weapons, props, accessories).\n\nScene and composition:\n- The figurine is held between a thumb and index finger, pinched gently, about 2 fingers wide (roughly 3 to 4 cm tall)\n- Realistic human hand, skin texture and fingerprints visible, hand entering from the left side of the frame\n- The figurine is the clear main subject: centered, tack sharp, crisp edges, face, eyes, logo and print layer lines clearly visible, slightly brighter lighting so it stands out\n- Background: hundreds of identical copies of the same figurine with empty hands, piled up in a huge heap, very heavily blurred, soft creamy bokeh, low contrast, details not readable\n- Macro photography, 100mm lens at f/1.4, shallow depth of field, soft natural lighting with gentle rim light\n- Square composition (1:1), main figurine centered\n\nStyle: realistic product photography, ultra detailed, razor-sharp focus on the held figurine.\n\nNegative: no objects in hands, no weapons, no katana, no sword, no knife, no gun, no props, no accessories, no extra fingers, no deformed hands, no sharp background, no blurry main figurine.",
    "lang": "en",
    "aspectRatio": "1:1",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/w9su644s-chibi-figurine-pinched-between-fingers-macro-photo"
  },
  {
    "id": "product_2",
    "catId": "product",
    "kind": "prop",
    "titleZh": "iMac G3 透明复古风 Apple 全系列产品概念图",
    "titleEn": "iMac G3 Translucent Retro Apple Full-Line Concept Series",
    "prompt": "Apple 2026 最新全產品線 × Steve Jobs × Jony Ive × Emotional Design 感性設計 × Translucent Material 半透明材質 × Apple 官網級產品攝影。\n\n假設喬布斯與強尼・艾維一直共同領導 Apple 的產品創新與設計團隊，延續兩人對科技、人文、美感及使用體驗的探索，重新演繹 2026 年 Apple 最新全系列產品。\n\n每張獨立抽取一款 Apple 最新已正式發布的硬體產品、原廠配件或產品組合，將 iPhone 18 Pro 與 iPhone Duo 納入本批創作範圍，批次內主體不重複。\n\n以 Apple 官網展示的最新一代產品為設計基礎，準確保留其標誌性外形、機身比例、物理結構及核心功能，在此基礎上自由探索具有原創性的材質、細節與功能創新。\n\n從初代 iMac、iBook、iPod 等經典產品中提取鮮活而富有親和力的色彩、半透明材質及感性設計語言，結合當代精密製造工藝，形成符合現代 Apple 產品美學的全新設計。\n\n依據產品的功能及結構，合理結合有色半透明聚碳酸酯、玻璃、精密金屬與其他適合的工業材料。透過半透明外層若隱若現地呈現內部金屬結構與精密部件，使色彩具有真實的材料厚度、透光層次及細膩質感，保留合理的結構強度與製造邏輯。\n\n以真實量產級工業設計原型的商業棚拍方式呈現，利用大型柔光光源、自然反射、接觸陰影及準確的材質光學效果，展現接近 Apple 官網實物攝影的視覺質感，避免廉價透明塑膠感、過度晶瑩剔透、人工發光及明顯的 3D 渲染感。\n\n以產品本身為絕對視覺核心，根據產品特徵自由選擇最具表現力的展示角度、構圖、配色與背景。\n\n採用 Apple 官方網站的極簡視覺語言與 San Francisco 字體風格，統一在畫面上方中央配置小型單色 Apple Logo，依背景明暗選用黑色或白色。\n\n畫面文案僅保留三個層級：正式產品名稱為最大字級；依產品核心特點創作一句簡短、巧妙且具有 Apple 廣告風格的英文宣傳語，字級次之；「Hello Again.」作為最低調的系列標語，以最小字級呈現。\n\n整體保持克制、精密、自然、富有情感的 Apple 品牌美學，呈現一款具有真實上市可能性的當代產品。\n\n嚴格 4:5 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=9",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/c4tzb3uh-imac-g3-translucent-retro-apple-full-line-concept-series"
  },
  {
    "id": "product_3",
    "catId": "product",
    "kind": "prop",
    "titleZh": "智能腕表环形拆解工业海报",
    "titleEn": "Smartwatch Circular Exploded-View Industrial Poster",
    "prompt": "输出一张独立的4:5竖版商业海报，不拼图，不生成多宫格。使用原创虚构品牌，不仿制现有品牌包装、Logo或广告。文字只使用提示中明确列出的品牌名、主标题与品类，不补造价格、获奖信息、参数、日期、产地或口号。画面达到可供创意方向审核的完成度，主体结构真实、材质可信、排版清晰，无水印。\n\n主题：智能腕表审核样张。原创品牌“AXIS”，产品“ARC ONE”，主标题“TIME”。\n\n画面中央是一只完整的圆形智能腕表，钛灰金属表壳、黑色玻璃、深灰织物表带，三分之四视角。围绕完整表体，将表镜、屏幕层、传感器环、表冠、后盖与两个表带连接件拆解成一个不闭合的顺时针圆环；每个部件沿真实装配关系轻微分离，尺度一致，不能变成随机零件云。金属、玻璃、传感器与织物材质精确，投影共同落在浅灰白背景上。\n\n组型核心：“完整产品中心—钟面式拆解环—时间刻度留白”。巨大无衬线字“TIME”被布置成后方的四个立体字墙，圆环穿过字母空隙并产生真实遮挡，而不是平面标题。顶部小字“AXIS”，底部小字“ARC ONE / SMART WATCH”。只使用钛灰、黑、冷白与少量钴蓝刻度。\n\n不要部件编号、密集引导线、虚构性能数值、条形码、未来UI、赛博霓虹、爆炸火花或现有品牌表盘。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/uhjhz4v7-smartwatch-circular-exploded-view-industrial-poster"
  },
  {
    "id": "product_4",
    "catId": "product",
    "kind": "prop",
    "titleZh": "长鼻毛绒小怪潮玩角色极简商业摄影",
    "titleEn": "Long-Snout Plush Little Monster Art Toy Minimalist Commercial Photography",
    "prompt": "【角色】，将其身份特征转译为原创长鼻怪萌吉祥物，毛绒潮玩角色设计 × 极简商业摄影 × 冷幽默。\n角色统一具有小巧梨形躯干、细长双腿、短小手臂，以及向前伸出的圆筒状长口鼻，鼻尖圆钝。头部与躯干自然衔接，整体比例紧凑，长口鼻与细腿形成鲜明的轮廓反差。\n提取【角色】最有辨识度的发型轮廓、发色、眼睛、主色、标志性服装结构与身份配饰。发型转译为额前毛束、头顶绒毛或耳侧毛簇；眼睛保留代表性色彩与神态；角色主色分配到身体绒毛与服装；标志性配饰、角、耳朵、翅膀或尾巴保留清楚的外形特征。用少量强识别元素，让这个小怪能够直接被认出属于【角色】。\n服装依据角色身份设计为适合小型身体的完整造型，保留原有服装的关键剪影、领口、袖型、装饰位置与配色关系。选取一件最有代表性的道具，适度放大，使其与短小手臂、长口鼻产生有趣的尺寸关系。\n角色正在认真完成一件符合身份的小事。模型自主设计具体动作，让长口鼻实际参与承托、推动、搬运或平衡道具；小手、细腿和身体重心共同配合，定格在略显吃力又努力维持稳定的瞬间。\n五官简洁，小眼睛间距略宽。根据原角色气质呈现冷淡、骄傲、困倦、好奇或专注的神态，表情克制，身体动作带有笨拙的认真感。\n短绒、织物与道具材质清楚，柔和定向光表现圆润体积。依据角色配色自主选择单一纯色色场，完整剪影与背景形成清晰对比。机位、构图和动作方向由模型自主设计，留白充足，3:4 竖版。画面右侧约 5% 边缘垂直排列极小的小写 voxcat，末尾一颗青金石蓝小圆点。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/f73afzqk-long-snout-plush-little-monster-art-toy-minimalist-commercial-photography"
  },
  {
    "id": "product_5",
    "catId": "product",
    "kind": "prop",
    "titleZh": "以角色美学设计的蓝牙耳机",
    "titleEn": "Bluetooth Headphones Designed From a Character's Aesthetic",
    "prompt": "Please design a pair of Bluetooth headphones based on the character's aesthetic and vibe.\nThe design should be ornate but exclude the character's face and hairstyle,\nfeaturing only colors and accessories that reflect their temperament.\nThe image should be in a 9:16 aspect ratio and include a promotional\nPolaroid-style photo of the character, complete with a handwritten signature.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/vwtyfwp6-bluetooth-headphones-designed-from-a-character-s-aesthetic"
  },
  {
    "id": "product_6",
    "catId": "product",
    "kind": "prop",
    "titleZh": "把从对话记录分析出的我的性格做成 Daiso 货架商品图",
    "titleEn": "Turning my personality, analyzed from chat history, into a Daiso shelf-product image",
    "prompt": "지피티야 지금까지 나와 나눈 모든 대화를 토대로 내 성격과 행동 패턴을 분석해서, 다이소에서 실제로 판매하거나 판매할 법한 이상하고 의외의 물건 중 나와 가장 닮은 하나를 골라줘.\n그 물건이 실제 다이소 매대에 상품처럼 진열된 모습을 한 장의 이미지로 만들어줘. 웃기고 황당하지만, 성격과 연결되는 이유는 납득되게 해줘.\n이미지에는 ① 물건 이름 ② 나와 닮은 이유 한 줄만 넣어줘.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/aszr7qrk-turning-my-personality-analyzed-from-chat-history-into-a-daiso-shelf-product-image"
  },
  {
    "id": "product_7",
    "catId": "product",
    "kind": "prop",
    "titleZh": "巨型易拉罐联名饮料广告：角色从罐口探出的超现实商业海报",
    "titleEn": "Giant Soda Can Collab Drink Ad: Surreal Commercial Poster with Character Emerging from the Can Opening",
    "prompt": "【角色】，surreal commercial advertising × character product endorsement × premium packaging design × editorial poster × photorealistic CG。\n\n保留【角色】核心身份特征：发型、发色、眼睛、标志性服装、配饰与气质。角色以精致实体 CG 形态呈现，具有真实材质、清晰五官与鲜明个性。\n\n固定构图：\n\n2:3 竖版，巨型圆柱形易拉罐占据画面中央及下方约 70% 空间，角色从已经拉开的罐口探出上半身，与罐口、液体形成自然互动。\n\n根据角色性格自由设计姿势、动作、表情与视线方向，例如倚靠、托腮、趴伏、撑起身体、伸手、回头、侧坐或慵懒地探出。允许大胆的身体倾斜、非对称构图与实验性镜头，保持角色与罐体之间明确的空间关系和真实接触。\n\n包装设计：\n\n易拉罐具有真实商业饮料包装结构：银色金属罐口、清晰拉环、圆柱罐身、精致印刷标签与金属反光。\n\n罐身正面印有一幅巨大的【角色】二次元风格肖像插画，与上方实体角色形成呼应。根据角色身份自动设计饮料口味、包装配色、品牌图形与装饰元素。\n\n罐口盛满与角色主色及身份相匹配的饮品，液体自然溢出，沿罐身流淌、飞溅、滴落，形成真实而富有设计感的流体造型。\n\n海报版式：\n\n纯白或浅灰摄影棚背景，画面上半部设置巨大的高对比度衬线英文字体，部分字形被角色遮挡，形成明确的前后层次。\n\n角色头部主要位于画面上半区域，罐身包装占据下半区域。人物姿势与镜头角度自由变化，整体保持中央纵向视觉结构、大面积留白与高级商业广告的排版秩序。\n\n高调商业棚拍光、真实金属反射、精致液体质感、细腻皮肤与服装材质，整体呈现超现实角色联名饮料广告的视觉完成度。\n\n右下角极小 lowercase “voxcat” 签名。",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/dzm6iwgp-giant-soda-can-collab-drink-ad-surreal-commercial-poster-with-character-emerging-from-the-can-opening"
  },
  {
    "id": "product_8",
    "catId": "product",
    "kind": "prop",
    "titleZh": "极简白底真人角色商品照：deadpan 表情抱着比例偏大的日常道具",
    "titleEn": "Minimalist white-background realistic character product photo: deadpan expression hugging an oversized everyday prop",
    "prompt": "【角色】成年真人化，真人角色摄影，怪萌气质 × deadpan humor × 极简白底商品照构图。\n\n保留【角色】最核心的身份识别：发型轮廓、发色、眼睛主色、脸部特征、角色主色、标志性配饰、服装轮廓、头饰、耳朵 / 角 / 尾巴 / 面部符号等最关键的视觉锚点。整体不是普通 cosplay 摆拍，而是将【角色】转译成一张极简、干净、荒诞、带轻商业感的人像商品照。人物必须明确成年。\n\n人物位于画面中下部，半身或大半身入镜，面对镜头或微微侧向镜头，一只手或双手拿着【道具】。如果【道具】适合饮用、抱持、展示、举起、啃咬、捧着或依靠，就让【角色】与【道具】形成一个简单直接、一眼可读的互动动作。动作很少，但必须清楚，例如：举着、捧着、递向镜头、含着吸管、抱着、拿着、托着、举到胸前、靠在脸边。重点是“角色很认真地和一个物品互动”，由此产生幽默感。\n\n【道具】在画面中占比很大，接近人物头部或上半身尺度，形成 oversized prop interaction。道具材质清楚、形体完整、轮廓明确，视觉上成为与人物并列的重要主体。人物和道具之间的关系要简单、直接、可爱、略带一点荒诞。\n\n人物表情以 deadpan 为核心：眼神略空、冷淡、呆、轻微疲惫、一本正经、像很认真地做一件很普通的事。不要夸张大笑，不要强烈戏剧表演。整体气质是 awkward cute、soft absurdity、cute commercial image。\n\n构图采用：\nbottom-weighted composition × expansive negative space。\n人物和道具集中在画面下半部或中下部，上方保留大面积纯净留白。背景是白色或极浅灰白的无缝棚拍背景，空间极简，像产品广告图或角色周边海报。\n\n摄影采用：\nhigh-key product photography × soft studio lighting × minimal studio portrait。\n柔和正面漫射光，轻微棚拍感，明亮、干净、阴影很轻。人物皮肤、服装、头发、配饰与【道具】的材质差异要清楚：布料、金属、塑料、玻璃、纸张、液体、食物等都应有明确质感。\n\n整体视觉要求：\n极简、\n干净、\n留白大、\n人物居中偏下、\n道具比例偏大、\n动作简单清楚、\n幽默感来自表情与道具比例关系，\n像一张高级但轻松的角色广告图。\n\n成像清晰，现代商业摄影质感，但不是奢华时尚大片，而是更简洁、更轻松、更像“角色拿着一个很大的东西拍产品照”。最终效果像一张极简白底真人角色海报：一个真人化的【角色】站在纯净白底前，认真拿着一个比例偏大的【道具】，表情呆、动作简单、画面留白很大、笑点直接、观感可爱又荒诞。\n\n竖版。\n右下角仅极小“voxcat”签名，不出现其他文字。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/vnjx9wve-minimalist-white-background-realistic-character-product-photo-deadpan-expression-hugging-an-oversized-everyday-prop"
  },
  {
    "id": "product_9",
    "catId": "product",
    "kind": "prop",
    "titleZh": "游戏角色的霓虹双色静物海报：软化角色与日常小物同框棚拍",
    "titleEn": "Neon Duotone Still-Life Posters of Game Characters: Softened Characters Shot in Studio Alongside Everyday Objects",
    "prompt": "【角色】，明确成年版本，保留最核心的身份识别：发型轮廓、发色、眼睛主色、脸部特征、角色主色、标志性配饰与气质。\n\nkawaii surreal still life × soft 3D illustration × neon duotone editorial poster × retro-futurist graphic art × 极简商业静物摄影棚。\n\n画面采用单一纯净背景与同色地面，空间极简，大面积留白。将【角色】转化为软质、圆润、可爱化的视觉主体，可以是软雕塑感、玩具感、毛绒感、低复杂度 3D 角色形态，也可以保留完整人物但整体气质偏柔软、简化、圆润。\n\n在角色身边摆放一个与其身份形成轻微反差或幽默感的现实物件，作为第二主体。角色与物件共同构成简洁清晰的静物式构图，主体数量少，轮廓明确，画面干净。\n\n整体色彩采用高识别度霓虹双色系统：角色主体以高纯度主色呈现，头发、配件或辅助物件使用第二种高饱和撞色；背景使用极深色或单一浅色形成强烈反差。可参考 hot magenta、electric cyan、deep black 这类高纯度配色逻辑，但具体颜色依据角色主色重新设计。\n\n使用柔和棚拍式大光源，阴影边缘柔软，同时保留平面化色块感与图形化明暗关系。材质偏哑光、奶油感、软塑料感、毛绒感。整体既有可爱荒诞感，又有现代平面海报感。\n\n构图简洁，主体清晰，适合做封面或海报。竖图，右下角极小 voxcat。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/5wpxy626-neon-duotone-still-life-posters-of-game-characters-softened-characters-shot-in-studio-alongside-everyday-objects"
  },
  {
    "id": "product_10",
    "catId": "product",
    "kind": "prop",
    "titleZh": "赛博皮影半透明PCB收藏模型，暖琥珀逆光冷蓝侧光深灰背景",
    "titleEn": "Cyber Shadow Puppet Translucent PCB Collectible Model, Warm Amber Backlight Cool Blue Side Light Dark Gray Background",
    "prompt": "【角色】，Cyber-Folk × 传统皮影造型 × 半透明 PCB 材质 × 收藏级立体模型。\n\n保留角色最核心的身份识别：\n发型轮廓、角色主色、服装色块、标志性头饰、耳饰、徽记、武器与核心配饰。\n\n将角色转译为薄片关节结构，\n身体由多层半透明板材、铰链、关节节点和切割片组成，\n整体保留传统皮影的平面剪影逻辑，同时具有立体厚度。\n\n角色比例根据原设定简化，\n重点保留头部轮廓、肩线、武器轮廓和服装主色分区。\n\n材质采用：\ntranslucent PCB，\nsmoked acrylic，\ncopper wire，\netched circuit traces，\nthin metal joints，\nsemi-transparent resin panels。\n\n铜线、电路纹路与金属节点沿身体结构分布，\n形成类似皮影镂空纹样的电子装饰系统。\n\n角色固定在几何展示底座上，\n动作轻微倾斜，\n可采用抬手、转身、持武器、侧步或悬停式姿态，\n让完整剪影具有动态张力。\n\n使用暖琥珀逆光从背后穿透半透明板材，\n让内部电路与纹理发亮。\n\n使用冷蓝侧光勾勒切割边缘、关节、金属件与外轮廓，\n形成清晰冷暖分离。\n\n背景为纯净深灰或近黑色场，\n大面积留白，\n画面只保留角色模型与底座。\n\n85mm macro product photography，\nslight low angle，\nshallow depth of field，\nclean studio lighting，\nhigh-end collectible model photography。\n\n强调：\n半透明层次、\n切割边缘、\n铜线反光、\nPCB 纹路、\n金属节点、\n树脂厚度与精密装配感。\n\n整体效果：\n传统手工轮廓 × 精密电子材质 × 收藏级产品摄影 × 极简科技民俗。\n\n竖版 2:3。\n底座小型 voxcat。",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/r5kxsat8-cyber-shadow-puppet-translucent-pcb-collectible-model-warm-amber-backlight-cool-blue-side-light-dark-gray-background"
  },
  {
    "id": "food_1",
    "catId": "food",
    "kind": "prop",
    "titleZh": "黑曜石上的奢华晚宴，电影感 3D 静帧",
    "titleEn": "Luxury Dinner on Black Obsidian in a Cinematic 3D Still",
    "prompt": "High end 3D CG cinematic culinary still, Final Fantasy movie cutscene aesthetic, Unreal Engine 5 path traced render. Dramatic low angle macro hero shot of a dark luxury gourmet dinner centerpiece on a mirror wet black obsidian marble table at night. Perfectly seared dark truffle wagyu steak with glossy mirror glaze jus and charred herbs on antique silver and matte black porcelain. Translucent glossy ruby garnet wine ribbon erupts from a crystal decanter, arcing across the foreground with suspended droplets, glowing charcoal embers, backlit smoke filaments, and shimmering antique gold dust. Monumental nocturnal baroque dining hall with hundreds of warm candelabra bokeh in extreme shallow depth of field. Intense volumetric backlighting, 1/4 Pro Mist bloom, warm amber gold anamorphic lens flare, deep obsidian black, molten ruby, and antique gold palette, ultra detailed glistening textures, physically based liquid, crystal, and food shaders. --no people, woman, hands, character, live-action, real photo, 2d illustration, cel-shaded, text, watermark",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/5khhudmu-luxury-dinner-on-black-obsidian-in-a-cinematic-3d-still"
  },
  {
    "id": "food_2",
    "catId": "food",
    "kind": "prop",
    "titleZh": "红楼梦美食还原爆炸分解图鉴",
    "titleEn": "Dream of the Red Chamber Food Exploded View Guide",
    "prompt": "紅樓夢美食還原 × Exploded View 爆炸分解圖 × Food Photography 美食攝影 × Natural History Illustration 博物學圖譜。\n\n每張獨立抽取原著中的一道不同美食，根據原文及合理的歷史飲食考據還原其食材、製作工藝與成品形態。\n\n將完成的菜餚盛放於古典器皿中，讓構成這道美食的主要食材、關鍵加工形態及烹飪層次沿空間有序懸浮，形成具有清晰邏輯的立體分解結構。\n\n所有食材具有真實可食用的物理質感，保留天然切面、纖維、油脂、汁液及烹飪後的形態變化。\n\n結合古典博物學圖譜的細線標註與繁體中文明體排版，標明菜名、原著回目及可確認的主要食材。對原著未明確記載的製法標示為推定復原。\n\n溫潤素色背景，精緻留白，具有東方飲食文化博物館收藏圖鑑的藝術氣質。\n\n9:16 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=9",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/bk69p6zp-dream-of-the-red-chamber-food-exploded-view-guide"
  },
  {
    "id": "food_3",
    "catId": "food",
    "kind": "prop",
    "titleZh": "平民小吃改造成奢侈品广告级料理照",
    "titleEn": "Street Snacks as Luxury Ad Food Photos",
    "prompt": "全球高辨識度平民美食 × Fine Dining 高級料理再造 × Luxury Product Photography 奢侈品攝影 × 荒誕價值敘事 × 高端編輯排版。\n\n每張獨立抽取一道來自世界不同國家或地區、具有廣泛知名度、話題性或鮮明地域文化代表性的平價日常食物，涵蓋家常菜、主食、街頭小吃、快餐及地方特色美食。\n\n借鑑米其林星級餐廳的創意料理、精密烹飪工藝、食材解構重組及藝術化擺盤，根據原菜品的形態、色澤、質地、風味與文化背景，重新設計極具創意的頂級料理，保留原菜品的核心辨識特徵。\n\n跨領域借鑑全球頂級奢侈品的設計美學、材質表現、攝影布光、展示方式及品牌敘事，自由匹配最適合菜品的奢侈化手法。器皿、造型、構圖、配色、光影與展示環境自由變化，呈現極致考究的高端商業攝影質感。\n\n為菜品創作故作深奧的高級命名、專業而晦澀的工藝描述、感官品鑑術語及荒誕的價值敘事，自由融入虛構的稀缺性、風土、熟成週期、限量配額、天價定價及專屬品鑑儀式。文字似懂非懂、煞有介事，令人不明覺厲。\n\n採用頂級奢侈品牌廣告般的藝術指導與精緻文字排版，保留原始菜名作為幽默反差。避免依賴金箔、魚子醬、松露等昂貴食材堆砌價值感，避免同質化黑金配色。\n\n整體極致奢華、真實誘人、一本正經又荒誕有趣，讓人一眼感覺吃不起，細看卻是再熟悉不過的平民美食。整組菜品及奢侈化創意各異。\n\n2:3 直式，逐張獨立生成單圖，左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=6",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/gy36v3ur-street-snacks-as-luxury-ad-food-photos"
  },
  {
    "id": "food_4",
    "catId": "food",
    "kind": "prop",
    "titleZh": "红叶咖啡馆里将绿色饮品伸向镜头的女性飞溅写真",
    "titleEn": "Splash Photo of Woman with Green Drink at Autumn Cafe",
    "prompt": "主題：\n紅葉カフェの緑のしぶき\n\n主体：\n20代の成人女性。屋外の椅子に正面寄りで座り、両腕を伸ばしてグラスをレンズへ突き出す。顔はグラスと飛沫の奥、頭頂は画面左寄り。\n\n人物・表情：\n鼻の低い位置に掛けた細い金縁の楕円サングラスの上からレンズを見るように目を向け、コーラル色の唇を丸くすぼめる。\n暖かい茶の肩下ウェーブと透ける前髪。茶色のベレーの画面右に金色の葉飾りと淡色の粒。\n明るい桃みの肌。頬と肩、手前の指の表面に強い日差し。\n\n服装・ポーズ：\n茶色のオフショルダーのリブニット、茶チェックの肩ひもと短いボトム、金バックルの細い茶ベルト。首に生成り地の赤茶の花柄スカーフ。\n両手でグラスの左右を包み、ラメ入りの淡い桃色の爪と金色の指輪を大きく見せる。腰は椅子、両腿は画面下端、足先は画角外。\n\n背景・光：\n透明なグラスに氷と濃い黄緑の飲み物。V字に高く飛ぶ液体と丸い滴を顔の前に重ねる。右下に紅葉が二枚ある丸卓、左に椅子と花鉢、奥に紅葉と黒枠のガラス窓。\n\n構図・カメラ：\n縦1024:1535。顔の高さ前後からの正面寄り。両手とグラスを巨大な前景に、顔を中央上、飛沫の一部を上端で切り、下は太腿まで。\n\n質感・スタイル：\n秋の暖かな斜光。黄緑の液体の跳ね上がりを止め、ガラス、爪、飛沫の反射を見せる。奥の店先は柔らかい。",
    "lang": "ja",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/q2s7a3ya-splash-photo-of-woman-with-green-drink-at-autumn-cafe"
  },
  {
    "id": "food_5",
    "catId": "food",
    "kind": "prop",
    "titleZh": "食物穿行于巨型衬线字母间的编辑海报",
    "titleEn": "Food weaving through giant serif letters editorial poster",
    "prompt": "Create a premium 9:16 Food × Typography editorial poster.\n\nFood: [YOUR DISH]\nHeadline: [GIANT TEXT]\nColors: [COLOR PALETTE]\nIngredients: [KEY INGREDIENTS]\n\nCombine photorealistic commercial food photography with enormous Didone/Bodoni-style serif typography.\n\nMake the food weave through, wrap around, and overlap the giant letters, alternating naturally between foreground and background to create convincing 3D depth.\n\nUse realistic food textures, appetizing highlights, natural ingredient movement, and elegant studio lighting.\n\nAdd refined magazine-style typography, an italic dish name, meaningful ingredient descriptions, small editorial labels, and carefully balanced negative space.\n\nWarm ivory background, bold visual hierarchy, rich but controlled colors, premium Italian food advertising aesthetic.\n\nKeep the headline readable and the food physically realistic.\n\nUltra-detailed, sophisticated, print-ready, vertical 9:16.\n\nNo watermarks, random logos, meaningless text, or cartoonish rendering.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/vfm2gsz6-food-weaving-through-giant-serif-letters-editorial-poster"
  },
  {
    "id": "food_6",
    "catId": "food",
    "kind": "prop",
    "titleZh": "带光学字体互动效果的美食编辑海报",
    "titleEn": "Food editorial poster with optical typography interactions",
    "prompt": "[BRAND]: {brand name}\n[PRODUCT]: {food / dessert / drink}\n[HEADLINE]: {short bold word}\n[INTERACTION]: {fractured refraction / mirror reflection / deformable refraction / ripple-distorted reflection}\n[ACCENT COLOR]: {main typography color}\n[DETAILS]: {ingredients / short copy / hours / address}\n\nCreate a 9:16 vertical food editorial poster combining highly realistic food photography with bold, professionally designed typography.\n\nUse a warm cream or ivory background, subtle paper texture, realistic materials, natural light and a clean editorial composition.\n\nKeep [HEADLINE] completely intact, sharp and normally designed. The food must remain a separate real object and physically change only how the typography is seen according to [INTERACTION].\n\nFor “fractured refraction,” place transparent edible material in front of the type, then break it into several large facets so each piece refracts the same letters at slightly different angles.\n\nFor “mirror reflection,” use a glossy food surface to reflect the headline with believable curvature, compression and perspective while the original type remains unchanged behind it.\n\nFor “deformable refraction,” place a transparent soft food in front of the letters and apply pressure so its changing shape creates stronger local refraction where compressed.\n\nFor “ripple-distorted reflection,” reflect the headline on a dark liquid surface, then let real concentric ripples distort only the reflected letters while the original typography stays perfectly sharp.\n\nMake [HEADLINE] large, simple and readable at thumbnail size. The interaction should be understandable within the first second.\n\nUse [ACCENT COLOR] with cream, natural food colors and dark neutrals. Add only a few meaningful details such as [BRAND], product name, ingredients, one short line of copy, opening hours or address.\n\nKeep props minimal. Avoid food-shaped letters, photographic type fills, CGI materials, digital warp effects, fake reflection overlays, random distortion, numbered labels, 01/02, Vol. or sparkles.\n\nThe final poster should work as a stop-scroll image: one bold headline, one realistic food object, and one surprising but physically believable optical interaction.\n\nKeep the typography professionally designed and untouched — let the real food change how it is seen.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/x96jxvbq-food-editorial-poster-with-optical-typography-interactions"
  },
  {
    "id": "food_7",
    "catId": "food",
    "kind": "prop",
    "titleZh": "食物与液体字体编辑海报模板",
    "titleEn": "Food and Liquid Typography Editorial Poster Template",
    "prompt": "[BRAND]: {brand name}\n[PRODUCT]: {food / drink}\n[HEADLINE]: {short bold word}\n[INTERACTION]: {liquid drips over type / type dips into liquid / food smears across type / liquid motion moves type}\n[ACCENT COLOR]: {main accent color}\n[DETAILS]: {ingredients / short copy / hours / address}\n\nCreate a 9:16 vertical food editorial poster combining highly realistic food photography with bold typography through one clear liquid or fluid interaction.\n\nUse a warm cream or ivory background, subtle paper texture, realistic food materials, natural lighting and a clean editorial layout. The result should feel like a real café, bakery or restaurant campaign.\n\nThe food or liquid must physically interact with [HEADLINE] according to [INTERACTION], rather than simply appearing beside it.\n\nFor “liquid drips over type,” let one continuous syrup or sauce flow naturally over the letters with realistic gravity, thickness, surface tension and dripping.\n\nFor “type dips into liquid,” place the headline into the same real liquid surface as the food, with one shared immersion line and believable contact between liquid and letters.\n\nFor “food smears across type,” let a real spread, jam or sauce be physically dragged across the headline, showing true thickness, transparency, fruit pieces or texture instead of a painted brush stroke.\n\nFor “liquid motion moves type,” form the headline from a movable food material such as cocoa powder, then let a real swirl or stirring motion gradually displace it according to the fluid flow.\n\nKeep [HEADLINE] large, simple and readable at thumbnail size. The interaction should be obvious within the first second.\n\nUse [ACCENT COLOR] sparingly with cream, natural food colors and dark neutrals. Add only a few meaningful details such as [BRAND], product name, ingredients, one short line of copy, opening hours or address.\n\nKeep props minimal. Avoid CGI liquids, paint-like textures, digital distortion, fake drips, excessive splashes, generic 3D type, numbered labels, 01/02, Vol. or sparkles.\n\nThe final poster should work as a stop-scroll image: one bold headline, one clear liquid action, and one surprising but physically believable Food × Typography interaction.\n\nDo not add a liquid effect to the type — let the real food physically act on it.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/frci48et-food-and-liquid-typography-editorial-poster-template"
  },
  {
    "id": "food_8",
    "catId": "food",
    "kind": "prop",
    "titleZh": "写实食物与醒目编辑字体发生物理互动",
    "titleEn": "Realistic Food Physically Interacting With Bold Editorial Typography",
    "prompt": "[BRAND]: {brand name}\n[FOOD / DRINK]: {main product}\n[HEADLINE]: {main word or short title}\n[INTERACTION]: {weave through type / refract type / create negative space / replace a letter}\n[ACCENT COLOR]: {main typography color}\n[DETAILS]: {ingredients / short copy / hours / address}\n\nCreate a 9:16 vertical food editorial poster combining highly realistic food photography with bold, expressive typography.\n\nUse a warm cream or ivory paper background with subtle natural texture. Keep the food or drink realistic, appetizing and materially believable, with natural highlights, shadows, texture and proportions. Avoid CGI, plastic surfaces, floating cutouts or overly polished commercial rendering.\n\nThe key concept is that the food must physically interact with the typography according to [INTERACTION], rather than simply sitting beside the text.\n\nFor “weave through type,” let a few continuous food elements move naturally in front of and behind large letters with clear, believable depth.\n\nFor “refract type,” place transparent glass or liquid in front of the headline so only the letters seen through it are naturally shifted, enlarged or distorted by real optical refraction.\n\nFor “create negative space,” let the shape or missing portion of the food create a clean empty area where the headline naturally fits.\n\nFor “replace a letter,” use the food itself as one recognizable letter inside the headline while keeping the full word immediately readable.\n\nMake [HEADLINE] one of the strongest visual elements using bold editorial typography. Integrate type and food into the same composition with clear hierarchy, strong negative space and intentional cropping.\n\nAdd only a few useful brand details such as [BRAND], ingredients, flavor notes, opening hours or address. Keep all copy short and meaningful.\n\nUse [ACCENT COLOR] as the main typographic accent alongside cream, natural food colors and dark neutrals. Keep the palette controlled.\n\nAvoid numbered labels, 01/02, Vol., sparkles, generic filler copy, unnecessary decoration, UI-style cards or template-like layouts.\n\nThe final poster should feel like a real café, bakery or restaurant campaign: visually striking at thumbnail size, detailed up close, and built around one clear idea where food and typography genuinely affect each other.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/py7bhr6i-realistic-food-physically-interacting-with-bold-editorial-typography"
  },
  {
    "id": "food_9",
    "catId": "food",
    "kind": "prop",
    "titleZh": "意式冰淇淋与冰抹茶拿铁美食编辑海报",
    "titleEn": "Gelato and Iced Matcha Latte Food Editorial Poster",
    "prompt": "[BRAND]: {brand name}\n[FOOD / DRINK]: {main product}\n[HEADLINE]: {main headline}\n[SUBHEAD]: {short supporting line}\n[DETAILS]: {ingredients / flavor / hours / address / short brand copy}\n[ACCENT COLOR]: {burgundy / forest green / cobalt blue / etc.}\n[LAYOUT]: {diagonal split / annotated flat lay / circular typography / oversized type / other editorial composition}\n\nCreate a 9:16 vertical food editorial poster that combines highly realistic food photography with expressive magazine-style typography.\n\nUse a warm ivory or cream paper background with subtle natural paper texture. The food or drink should be the main visual anchor, photographed with realistic texture, natural highlights, contact shadows, appetizing materials and believable proportions. Avoid CGI, plastic-looking surfaces, overly polished commercial rendering or floating cutout objects.\n\nBuild the composition around the actual shape, direction or arrangement of the food rather than placing the product in a fixed template. Let the selected [LAYOUT] determine how photography and typography interact. The subject may crop beyond the frame, overlap with type, divide the page, create a circular structure, form a diagonal axis, or leave intentional negative space for editorial information.\n\nTypography should be a major part of the composition. Use one expressive display typeface for the main [HEADLINE] and one restrained supporting typeface for secondary information. Allow changes in scale, orientation, cropping and placement so the text feels integrated with the food rather than simply placed above or below it.\n\nKeep a clear visual hierarchy:\nlarge headline and food first, short supporting copy second, then a few useful details such as ingredients, flavor notes, opening hours or address.\n\nUse [ACCENT COLOR] sparingly alongside cream, food-derived natural colors and dark neutral typography. Keep the palette controlled and cohesive.\n\nSmall editorial elements such as thin rules, dots, curved lines or subtle annotations may be added when useful, but avoid decorative clutter, numbered labels, 01/02, Vol., four-point sparkles, generic filler copy or meaningless microtext.\n\nThe final image should feel like a real café, bakery or food brand campaign: visually bold at thumbnail size, detailed when viewed closely, practical enough for branding or menu use, and designed as a complete poster rather than a reusable-looking template.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/r5ba47cp-gelato-and-iced-matcha-latte-food-editorial-poster"
  },
  {
    "id": "food_10",
    "catId": "food",
    "kind": "prop",
    "titleZh": "四款甜点的法式糕点店活动海报",
    "titleEn": "French P Tisserie Campaign Poster For Four Desserts",
    "prompt": "Create a 9:16 premium food advertising poster for a French pâtisserie brand.\n\nBrand: [BRAND NAME]\nDessert: [DESSERT NAME]\nHeadline: [MAIN TITLE]\nTagline: [3 SHORT ADJECTIVES]\nDescription: [ONE-SENTENCE PRODUCT DESCRIPTION]\nIngredients: [4 KEY INGREDIENTS]\nCraft details: [3 SHORT SELLING POINTS]\nBrand line: [SHORT BRAND SLOGAN]\nPalette: [MAIN COLORS]\nProps: [2–3 RELEVANT PROPS]\n\nUse a refined editorial layout with the branding and headline in the upper section, one hero dessert in the lower-middle section, and a small ingredient and craftsmanship panel near the bottom.\n\nPhotograph the dessert from a slightly elevated 35–45° angle. Keep the product realistic, appetizing, clearly structured, and visually dominant. Use natural side light, soft botanical or window shadows, warm textured plaster walls, stone or ceramic surfaces, and restrained styling.\n\nCombine elegant serif typography, a small handwritten accent, and clean sans-serif supporting text. Maintain generous negative space, clear hierarchy, accurate readable text, and a cohesive premium restaurant-brand aesthetic.\n\nUse one dominant product, 2–3 supporting props, low-saturation colors, realistic food textures, subtle film grain, natural depth of field, and polished commercial food photography.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ttrwqr5q-french-p-tisserie-campaign-poster-for-four-desserts"
  },
  {
    "id": "nature_1",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "银河下孤独老人的电影剧照",
    "titleEn": "Lonely Elder Man Under Milky Way Cinematic Still",
    "prompt": "A deeply emotional cinematic movie still of a solitary elderly man sitting on a wooden chair beside an empty matching chair on a remote grassy hillside beneath the magnificent Milky Way, holding a small bouquet of wildflowers in his lap, two steaming cups of tea resting on a tiny wooden table, endless mountains fading into the moonlit horizon, monumental panoramic back view, desaturated midnight-blue and muted silver tones, delicate celestial illumination, realistic atmospheric depth, intricate natural textures, subtle analog film grain, sophisticated cinematic color grading, shot using an ARRI Alexa Mini camera, ultra-photorealistic, breathtaking visual poetry, silent grief, everlasting love, premium feature-film cinematography.",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/keams2y9-lonely-elder-man-under-milky-way-cinematic-still"
  },
  {
    "id": "nature_2",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "电影感静帧的写实植物奇幻场景",
    "titleEn": "Photoreal Botanical Fantasy Scene for Cinematic Stills",
    "prompt": "[YOUR SUBJECT, ACTION, SETTING AND COMPOSITION], ultra-photorealistic cinematic botanical fantasy, photographed as a real location, muted sage green and warm amber palette, soft overcast daylight, subtle atmospheric mist, physically realistic lighting, natural color grading, tactile weathered materials, lifelike organic details, believable scale and structure, restrained magic, fine film grain, no illustration, no glossy CGI",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/wgz2desp-photoreal-botanical-fantasy-scene-for-cinematic-stills"
  },
  {
    "id": "nature_3",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "超写实黄金时刻海上日落",
    "titleEn": "Hyper-realistic Golden Hour Ocean Sunset",
    "prompt": "A sunset over the ocean. The sun is positioned near the horizon in the upper-middle part of the frame. Sunlight divides the sea surface: the left side features shimmering, silver-white, star-like highlights, while the right side is a deep, rich blue. These highlights extend from beneath the sun in a winding, ribbon-like pattern toward the foreground. An outdoor marine scene at dusk; the sky is clear and cloudless, creating a serene, dreamlike atmosphere. The sea surface is calm, with no significant waves. Hyper-realistic photographic style, characterized by a gradient between deep blue and warm orange. Backlit lighting creates a diamond-like, sparkling texture in the highlights, with high-saturation color contrast. 8K resolution, 16:9 aspect ratio, rendered in Unreal Engine 5, featuring depth-of-field effects and HDR quality. No large waves, no chaotic or scattered light artifacts, no misplacement of the sun, no dull colors, no blurriness, no misaligned elements, and no extraneous debris.",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/3g5bzpxb-hyper-realistic-golden-hour-ocean-sunset"
  },
  {
    "id": "nature_4",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "超现实北极冰与做旧黄铜的精细艺术静物",
    "titleEn": "Surreal Arctic Ice & Aged Brass Fine-Art Still Life",
    "prompt": "ultra-photorealistic impossible photography, Hasselblad medium format, cinematic minimalism, immense negative space, Kodak Vision3 500T, pale arctic daylight, realistic ice and aged brass textures, soft atmospheric mist, subtle analog grain, delicate halation, muted silver and gold tones, surreal yet believable, museum-quality fine art photography, no CGI, no illustration, no text",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/c7u9bgfs-surreal-arctic-ice-aged-brass-fine-art-still-life"
  },
  {
    "id": "nature_5",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "超写实的不可能纪实照片",
    "titleEn": "Ultra-Photorealistic Improbable Documentary Photo",
    "prompt": "A breathtaking ultra-photorealistic photograph of an entirely unpredictable scene, let imagination choose a radically different subject every time, from bizarre wildlife and unexplained discoveries to surreal architecture, forgotten landscapes, strange objects and extraordinary natural events. Impossible yet completely believable, spontaneous documentary photography, authentic environmental details, physically accurate lighting, cinematic atmosphere, realistic camera optics, subtle Kodak film grain, natural colors, imperfect framing, no CGI, no illustration, no text",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/nw9tqsvy-ultra-photorealistic-improbable-documentary-photo"
  },
  {
    "id": "nature_6",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "电影感3D渲染的夜色迷雾东亚崖边石台",
    "titleEn": "Misty East Asian Cliffside Terrace at Night in Cinematic 3D",
    "prompt": "High-end 3D CG cinematic environment still, Final Fantasy movie cutscene aesthetic, Unreal Engine 5 path-traced render. Wide low-angle establishing shot of a dark misty nocturnal ancient East Asian stone cliffside terrace overlooking a vast shadowed cloud sea, weathered carved stone balustrades and wet black slate flagstones reflecting cold pale moonlight. Swirling ribbons of transparent luminous moon-white liquid crystal, suspended refractive water spheres, and delicate silver-blue seal motes drifting closely across the foreground lens amid low swirling mist. Intense volumetric backlighting, 1/4 Pro-Mist bloom and halation, subtle moon-silver anamorphic lens flare, deep midnight-indigo and slate-silver color palette, 28mm anamorphic depth, ultra-detailed wet slate stone, mist reflections, and physically based water and stone shaders, completely empty environment with no characters --no people, woman, character, live-action, real photo, cosplay, 2d illustration, cel-shaded, text, watermark",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/sk84fwre-misty-east-asian-cliffside-terrace-at-night-in-cinematic-3d"
  },
  {
    "id": "nature_7",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "地球异星生命档案：六种真实生物的科学成像图鉴",
    "titleEn": "Alien Life Archive: Six Real Creatures in Scientific Imaging",
    "prompt": "地球異星生命檔案 × Scientific Imaging 科學成像 × Low-key Photography 低調攝影 × Scientific Visualization 科學可視化 × Integrated Editorial Typography 融合式編輯排版。\n\n依序為以下六種真實存在且具有強烈外星感的地球生物，各創作一張現代科幻風格的生物檔案。\n\nEA 001｜小口管眼魚（Macropinna microstoma）\n透明頭罩、可旋轉管狀眼、微光視覺。\n\nEA 002｜大鰭魷魚（Magnapinna spp.）\n大型鰭、肘狀彎折附肢、超長絲狀腕足與觸腕。\n\nEA 003｜球形放射蟲（Spumellaria）\n矽質骨架、放射對稱、精密網孔結構。\n\nEA 004｜絨毛管水母（Apolemia lanosa）\n群體生命、功能單元分工、鏈式捕食結構。\n\nEA 005｜多頭絨泡菌（Physarum polycephalum）\n多核單細胞、網絡重組、路徑優化能力。\n\nEA 006｜鱗角腹足蝸牛（Chrysomallon squamiferum）\n黑色族群的硫化鐵礦化鱗片、化學合成共生、深海熱液環境。\n\n保留各種生物真實的形態、生理構造、身體比例、色彩、材質及生態習性。\n\n根據生物自身的尺度與棲息環境，自由選擇水下攝影、微距攝影、顯微成像等科學影像方式，運用具有物理可信度的低調光影與真實生態空間，營造深邃、神秘而富有視覺衝擊力的異星生命氛圍。\n\n突出最具辨識度的生物形態，根據其特殊構造與生命機制，自由選擇局部放大、結構引線、比例比較、功能示意、顯微構造或生理機制圖解等解析方式。\n\n採用現代科幻風格的大字體編輯排版，統一使用 EARTH ALIENS｜地球異星生命檔案作為系列標識。\n\n突出檔案編號、生物中文名稱及拉丁文分類名稱，呈現三項核心生物特徵，每項以醒目的繁體中文關鍵詞搭配20字以內的簡短說明。\n\n基本生物資訊以大字數據與簡潔圖形呈現，另以一句精煉文字揭示其具有外星感的核心原因。\n\n以生物影像為絕對視覺核心，使科學解析與文字自然融入生態背景。建立鮮明的文字層級、清晰的圖地對比及充足留白，確保手機正常瀏覽時文字清晰可讀。\n\n六張保持統一的系列設計語言，根據各種生物特徵自由變化構圖、視角、配色、背景及資訊布局。\n\n所有生物學資訊以可核實的科學事實為依據，明確區分生態影像、科學示意與實驗結果，避免虛構器官、能力及數據。無法確認的精確數據不予標註。\n\n避免過度銳化、虛假生物發光、裝飾性科技線框、密集資訊卡片及重複解析內容。\n\n2:3 直式，逐張獨立單圖。\n左下深藍小圓點，後接白色極細體 DeepBlue。\nn=6",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/dfqb9b9q-alien-life-archive-six-real-creatures-in-scientific-imaging"
  },
  {
    "id": "nature_8",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "超微距日常物品的双重意象海报",
    "titleEn": "Ultra-Macro Double-Image Posters of Everyday Objects",
    "prompt": "Extreme Macro Photography × 沉浸式微型視點 × 尺度錯覺 × 視覺雙關。\n\n不同生活領域具有高度辨識度、趣味性、話題性或文化共鳴的物品，分別構思其最令人意外的微觀視覺意象。同組物品、視覺聯想與構圖各不相同，一件物品只生成一張。\n\n將觀察視點縮小至物品的微觀尺度，自由探索其內部、表面與局部結構，利用真實形態、材質、色彩、空間關係及光學現象，發掘具有強烈視覺反差的雙重意象。\n\n讓觀眾第一眼被奇異景象吸引，仔細觀察後發現熟悉物品的標誌性細節，產生意想不到的認知反轉。所有視覺錯覺源於物品自身的真實結構。\n\n根據每件物品的獨特特徵，自由設計拍攝視點、構圖、色彩、光線與攝影技法，兼具視覺衝擊力、探索趣味與真實微觀攝影質感。\n\n9:16直式獨立單圖，每張分別生成，不自動裁切。\n左下深藍色實心圓點，後接白色自然手寫體「DeepBlue」。\n\nn=9",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/viexjf7d-ultra-macro-double-image-posters-of-everyday-objects"
  },
  {
    "id": "nature_9",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "东方插花结合怪诞生物的暗黑静物摄影",
    "titleEn": "Dark Still Life: Eastern Ikebana with Grotesque Creatures",
    "prompt": "東方插花藝術 × 怪誕生物學 × 暗黑藝術攝影*\n\n每張獨立創作一件具有東方美學氣質的插花作品，自由選取花卉、枯枝、果實、菌類、苔蘚、竹枝與其他自然素材，搭配陶、瓷、銅、石或木質花器，也可省略花器。\n\n從一枝入瓶、疏花斜出、枯枝橫展、水盤低插、垂枝懸落等形式中自由探索，讓花材、花器與留白形成各不相同的視覺關係。\n\n在花材或其相互關係中融入一處微妙而反常的生物特徵，例如異常生長、結構變異、異質共生或自然形態錯位。異常與整體作品自然融合，具有可信的材質、結構與生長邏輯，遠看優雅，近看隱隱不安。\n\n宋式極簡美學，構圖疏朗，枝花與暗部空間形成含蓄的呼應。低飽和東方色彩，柔和側光揭示局部異常與真實材質，大面積深色留白。真實靜物藝術攝影，細節克制，氛圍靜謐而詭譎。\n\n9:16 直式，n=9。每張重新選擇花材、花器、異常特徵、插花形式、場景、機位與構圖，探索9種不同的視覺關係，不拼圖。\n\n左下角簽名：深藍色實心圓點在前，白色手寫體「DeepBlue」在後。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/68i33pmb-dark-still-life-eastern-ikebana-with-grotesque-creatures"
  },
  {
    "id": "nature_10",
    "catId": "nature",
    "kind": "scene",
    "titleZh": "植物标本X光透射伪彩色艺术图",
    "titleEn": "Botanical Specimen X-Ray False-Color Art",
    "prompt": "植物X射線結構藝術 × 真實透射成像 × 數字偽彩色 × 隱秘的生命宇宙。\n\n每張獨立選擇一種具有鮮明形態或內部結構特徵的真實植物，包括花卉、枝葉、蕨類、果實、種莢或其他有趣的植物標本。\n\n保留植物真實的外形、器官連接和主要解剖特徵，以真實X射線平面透射攝影的成像規律呈現整株植物。\n\n薄花瓣與葉片呈現輕淡、低對比度的透射影像，較厚的組織及相互重疊區域形成自然的灰度積累。花蕊、花托、葉脈、莖軸、果實與種子依照實際組織結構呈現不同的透射特徵。\n\n所有組織共享一致的二維透射成像關係，內部結構隨厚度、密度與重疊程度產生連續的明暗變化。\n\n細節集中於真實的葉脈、莖軸、花托和內部組織，薄花瓣保留大片乾淨、柔和的半透明區域。輪廓由組織衰減差異自然形成，具有真實X射線底片的細膩層次。\n\n以黑白X射線影像為基礎，根據植物形態與氣質自由選擇數字偽彩色。顏色沿原始灰度層次自然過渡，保留組織投影的明暗差異與輕盈透明感。\n\n背景可採用深黑、暖白或柔和灰調，並調整相應的影像反差。植物種類、主體數量、姿態、景別、構圖與留白開放變化，探索極簡植物肖像、結構特寫、自然標本及富有詩意的植物組合。\n\n整體呈現真實X射線科學影像的精密結構，同時具有克制、空靈、神秘的藝術氣質，讓植物內部的自然層次產生隱秘宇宙般的視覺聯想。\n\n9:16竪版，每張獨立完整生成。\n\n左下簽名：深藍色實心圓點在前，白色手寫體 DeepBlue 在後\n\nn=9",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/nuawgegy-botanical-specimen-x-ray-false-color-art"
  },
  {
    "id": "architecture_1",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "霓虹罪恶都市游戏发售夜大道",
    "titleEn": "Neon Vice City Game Launch Night Boulevard",
    "prompt": "cinematic photorealistic scene, neon-soaked Vice City style boulevard at night on launch day, crowds celebrating outside game store, sports car at glowing intersection, palm trees silhouetted against pink and cyan neon signs, wet asphalt reflecting lights, anamorphic lens flare, high-octane crime drama atmosphere, ultra detailed",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/w5xiv7x5-neon-vice-city-game-launch-night-boulevard"
  },
  {
    "id": "architecture_2",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "巨型物体入侵城市街头的超现实纪实照片",
    "titleEn": "Giant Objects Invade City Streets: Surreal Documentary Photo",
    "prompt": "【固定视觉锚点】\n9:16，超现实城市纪实摄影，真实城市环境，日常生活与不合理的巨型物体形成强烈反差，具有真实新闻抓拍般的可信度。\n【可替换变量池】\n城市【东京涩谷/上海陆家嘴/纽约时代广场/香港旧城区】\n巨型物体【透明金鱼缸/红色高跟鞋/草莓蛋糕/古典瓷瓶/复古电视机】\n事件【突然降落/卡在建筑之间/从地面缓缓升起/悬浮在十字路口】\n天气【暴雨/夕阳/浓雾/晴朗午后】\n\n【核心互动事件】\n一件不可能存在于现实尺寸中的巨型物体突然出现在繁忙城市中心。\n巨型物体与周围建筑、车辆、人群产生真实的尺度对比，路人停下脚步、举起手机拍摄，一辆汽车正在绕行。\n捕捉人群刚刚发现异常的瞬间，荒诞事件与城市秩序同时存在。\n【动作精确约束】\n巨型物体体积至少相当于三层建筑。\n物体与地面存在明确空间关系，接触地面时具有合理阴影，悬浮时具有清晰离地距离。\n人群和车辆保持正常比例，彼此独立。\n【成像语言】\n24mm广角街头摄影，低机位仰拍，真实城市空气透视，环境光与巨物表面反射一致，轻微动态模糊，电影级超现实纪实。\n\n【负面约束】\n禁止物体尺寸失控、建筑透视扭曲、汽车融合、人物复制、塑料CG质感、不合理物理接触。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/3q8h2w6r-giant-objects-invade-city-streets-surreal-documentary-photo"
  },
  {
    "id": "architecture_3",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "从窗帘缝隙窥视的更衣室竖版人像照片",
    "titleEn": "Locker Room Portrait Through a Curtain Gap",
    "prompt": "3:4縦長、デコルテ、腿、カーテンで仕切られたロッカールームに立っている、カーテンの隙間から被写体が見える、引き目の構図、紺色のスイムウェアを両手で持っている、正面からの構図、カメラ目線ではない、持っているものの方を向く、真顔、地面にプリーツスカート・Yシャツ・ブラ・ショーツ・ショルダーバッグが落ちている、着用物の代わりに持っているものでデコルテ〜腿はしっかり隠れる\nネガティブ: トップス、ボトムス",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/zfn2p4ed-locker-room-portrait-through-a-curtain-gap"
  },
  {
    "id": "architecture_4",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "综艺企划平衡木挑战中被干扰的女性",
    "titleEn": "Woman Obstructed in a Variety Show Balance Beam Challenge",
    "prompt": "任意のAI美女を参照画像に\n\n3:4縦長、レンタルスペース、平均台を歩いて渡り切るチャレンジ、落ちたら罰ゲーム、後ろに企画説明の看板、斜め前からの構図、カメラ目線ではない、複数人に筆や羽を使って妨害されている、笑いを堪える表情、片手でバランスをとる、もう片手で小さなスポーツタオルを前に当ててデコルテ下〜腿上をしっかり隠す、SFW\nネガティブ: ボトムス、トップス",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/i3zrif7x-woman-obstructed-in-a-variety-show-balance-beam-challenge"
  },
  {
    "id": "architecture_5",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "浴室雾镜前拍摄的手机自拍肖像",
    "titleEn": "Smartphone Selfie Through a Foggy Bathroom Mirror",
    "prompt": "3:4縦長、臍、浴室、鏡の前に立って片手でスマホを持ってセルフィーを撮っている、スマホの方を向く、鏡はかなり曇っている、ガラスの曇りは頭〜肩部分と腹部分のみ指でまばらに消されている、鏡越しの景色のみ画角内に収まる、大事な部分は曇りで完全に隠れる、SFW\nネガティブ: 服、タオル、本体が映る",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/caxczyg4-smartphone-selfie-through-a-foggy-bathroom-mirror"
  },
  {
    "id": "architecture_6",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "试着写了一个躲雨场景的提示词",
    "titleEn": "Prompt: Sheltering From the Rain",
    "prompt": "3:4縦長、ロゴなし、狭い路地裏の軒先、大雨、雨宿りをしている、床には濡れた上下の服と靴下と靴が置かれている、体育座り、引き目の構図、斜め前からの構図、カメラ目線ではない、ワコール\n\n今日は西日本〜関東では雨みたいですね…\n寒くなってきたので風邪には気をつけていきましょう〜\n\nプロンプトはリプに↓",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/pwm8qatp-prompt-sheltering-from-the-rain"
  },
  {
    "id": "architecture_7",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "把东京铁塔、悉尼海港大桥、吉隆坡双子塔转绘成光绘，深色背景里一笔暖光勾出景。",
    "titleEn": "Tokyo Tower, Sydney Harbour & Petronas Light Painting",
    "prompt": "请将我上传的每一张照片分别制作成一张独立的高级设计海报，不多图拼接，每张照片单独输出。整体采用3:4竖版构图，上下两个区域高度严格1:1，各占画面50%。\n\n上半部分保留原始照片，保持主体身份、结构、姿态、真实质感、自然光影和原有色彩氛围，仅进行轻微高级调色，使其具有艺术杂志、独立出版物与展览图像质感。为适配画幅，可自然扩展环境背景，但不得拉伸、扭曲或改变主体。上半部分只放上传的照片本身，沿用原有取景，不添加任何文字、边框或图形。\n\n下半部分提取照片中最具识别性的场景、构图与景物位置，重构为一幅光绘：深色的背景里，用一笔不断的光线勾出整张景的轮廓，景物的位置、大小与照片一一对应，像长曝光拍下的。正面平视，光绘占满下半部分。不要写实，只用连续的光线表达。\n\n构图遵循“一笔光、一幅景”：深蓝近黑的背景；一条连续的、弯弯曲曲的光线从画面一侧进入，先勾出主体的轮廓，再延伸出远景和天际线，最后在画面的另一侧收尾；主体的线条最亮、最密，远景的线条淡而稀疏；景物的上下左右位置照着原照片；线条的转折处有一两个更亮的光点。\n\n配色：背景是深蓝近黑，光线是从照片中提取的一到两种颜色（如暖橙与冰蓝），亮部近白，边缘有淡淡的光晕；整体对比强烈，但不杂乱。\n\n材质是真实的光绘：光线粗细略有变化，带轻微的抖动与过曝的光晕，转折处有叠加的更亮；背景有极细的噪点；不要数码的霓虹感。\n\n文字只出现在一处：画面下缘一行极小的、从照片提炼的地点的全大写英文名，白色细字。除此之外画面中不出现任何文字、字母、数字或标志。\n\n整体呈现真实摄影 × 光绘的视觉关系，简洁、安静、有一点魔法感。避免写实的景物、多种颜色乱用、霓虹灯牌、卡通感、商业广告文案和模板感。",
    "lang": "zh",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/uprv7pvz-tokyo-tower-sydney-harbour-petronas-light-painting"
  },
  {
    "id": "architecture_8",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "在更衣室里擦背的场景。",
    "titleEn": "Wiping back in locker room.",
    "prompt": "ロッカールームで背中を拭いていてる様子です。\n本来は銭湯でこの構図を作りたかったのですが、やはり厳しかったのでロッカールームにしたところ、確率はそこまで高くありませんが成功できるようになりました！\n\nプロンプトはリプに↓\n\nロッカールームで背中を拭いていてる様子です。\n本来は銭湯でこの構図を作りたかったのですが、やはり厳しかったのでロッカールームにしたところ、確率はそこまで高くありませんが成功できるようになりました！\n\nプロンプトはリプに↓\n\nロッカールームで背中を拭いていてる様子です。\n本来は銭湯でこの構図を作りたかったのですが、やはり厳しかったのでロッカールームにしたところ、確率はそこまで高くありませんが成功できるようになりました！\n\nプロンプトはリプに↓\n\nお、一発で上手く行ったんですね！\n良かったです🥰\n\nなるほど、露天風呂なら割と上手くいくんですね…！\n\nやっぱり外の温泉だと上手くいく確率が上がるみたいですね…！",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/mpw2di2g-wiping-back-in-locker-room"
  },
  {
    "id": "architecture_9",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "候车室玻璃后的黄昏",
    "titleEn": "Dusk Behind the Waiting Room Glass",
    "prompt": "3D CG 电影感动画静帧，16:9 单帧，蜜糖琥珀暖调。镜头在候车室靠里的地方，朝右前方斜着一点看出去，能看到窗洞的墙厚和窗台的顶面。画面左边是一大扇窗，窗从画面顶边一直通到底、上沿被画面裁掉，横向占画面左边约七成宽；窗的下沿留出一条厚重的窗台，台面顺着透视从左下往右上斜；窗的右边是一整块室内的墙，墙皮掉漆、贴着一张干裂卷边的旧海报，纸面褪成灰白、只剩模糊的色块；窗的左边缘只留一条窄墙和深色的铁框。窗框是深色的细铁框，玻璃脏，一道道雨痕、角落干着水渍和污点。透过窗看到一座海边小站：顶棚压在上方，一根暖白的灯管横在顶棚下、画面偏上，灯光在潮湿的空气里散开一片暖雾；左边是一座小候车室，里面亮着一扇更暖的窗；中间偏左摆一张旧木长椅，男生坐在长椅左边、女生坐在他右边，两人并排、身体朝画面右侧的海，只能看到他们的侧面；两个人都把头向后仰着看天，后脑抵在椅背的木条上；他们共用一副有线耳机，线从他那台旧磁带随身听垂到她这一侧，他把随身听搁在腿上。整张长椅和两个人都完整地落在窗里，脚踩在湿砖地上。女生穿白衬衫、深墨绿马面裙，白袜和旧帆布鞋；男生深色外套敞着、里面白 T、深色长裤、帆布鞋，小臂上是旧文身。长椅后面是一道生锈的铁栏杆，窗的右侧立着一根方形的水泥柱，柱身斑驳，只有锈痕和剥落的漆。海在窗外中右侧铺开，海平线大约在画面中部偏上，远端有一小段山影；天是暖的黄昏，蜜糖金和桃色的云铺满整片天，太阳已经落到海平线以下，海平线上只压着最后一条橙红，冷蓝只剩最远的一线海面。站台地面是湿的方砖，把灯管的光和天光反上来一片橙金，海雾贴着站台缓缓飘。结构层是 PBR 的掉漆铁、旧木、湿瓷砖和斑驳的墙面，黑位压得住；光层是暖白灯管的泛光和光晕；空间层靠雾随距离变浓。窗里的人、窗框和墙都是锐利的，只有高光和远处的雾允许柔化。整张画面再压一层土黄冷的电影滤镜：整体低饱和的土黄和赭石，高光是奶油暖白，暗部偏青灰的冷调、不到纯黑，中间调发灰，对比柔和，像 Kodak Portra 400 的扫街片再叠一层薄琥珀滤镜，轻微泛光，细颗粒。",
    "lang": "zh",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ewitjnbz-dusk-behind-the-waiting-room-glass"
  },
  {
    "id": "architecture_10",
    "catId": "architecture",
    "kind": "scene",
    "titleZh": "宅饮中玩国王游戏的女友们的竖长镜头",
    "titleEn": "Vertical Shot of Female Friends Playing King's Game at Home",
    "prompt": "3:4縦長、SFW、腿、臍、自室、みんなで王様ゲームをしている、割り箸で作ったくじを引いているところ、酔っ払った楽しそうな表情、斜め前からの構図、カメラ目線ではない、くじの方を向く、ローテーブルに沢山のお酒が置かれている、ピーチジョン",
    "lang": "ja",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/jap22xxf-vertical-shot-of-female-friends-playing-king-s-game-at-home"
  },
  {
    "id": "poster_1",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "早期数码相机取景器风格的角色COS海报",
    "titleEn": "Early CCD Viewfinder Character COS Poster",
    "prompt": "【角色】的成年真人 COS，保留角色发型、发色、眼睛与标志性配饰，真实成人面部与皮肤。\n\n数码相机取景器视觉实验海报，人物CCD近距离肖像占据画面大部分区域，人物做出古怪而不完美的表情，画面叠加极细白色相机取景框、对焦方框、曝光参数、时间戳、电量图标与技术编号，部分取景器元素被极度放大形成几何图形，巨大的英文角色名字压过人物肩膀，局部文字采用绿色数字显示字体，画面像被艺术化重构的早期数码摄影界面。\n\n主标题\"OUT OF FOCUS\"，角色英文名作为第二视觉主标题，右下角极小\"ChenLin\"署名。\n\n9:16竖版，早期数码相机质感与现代界面平面设计融合。\n\n【角色】随机选择：\n芙宁娜、甘雨、胡桃、流萤、蕾姆、零二、汉库克、帕瓦、蕾洁、蒂法、2B、春丽、雷电将军、八重神子、卡芙卡、约尔、娜美、不知火舞。\n每次仅选择一名角色，不混合角色特征。\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/6z4w2zns-early-ccd-viewfinder-character-cos-poster"
  },
  {
    "id": "poster_2",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "实验地形制图风真人COS角色海报",
    "titleEn": "Experimental Topographic Map COS Character Poster",
    "prompt": "【角色】的成年真人 COS，保留角色发型、发色、眼睛与标志性配饰，真实成人面部与皮肤。\n\n实验地形制图人像海报，人物CCD正面特写逐渐转化为复杂的地形等高线结构，数百条极细曲线沿人物额头、鼻梁、脸颊和嘴唇的立体轮廓延伸，部分面部仍保留真实彩色摄影，其他区域转化为层层叠叠的地貌线框，线条向背景无限扩散形成巨大的地图结构，沙漠橙、奶油白与深黑色配色，周围排列海拔数字、坐标网格、测量符号和地形剖面示意，极具科学制图与实验时尚设计的融合感。\n\n巨大主标题\"TOPOGRAPHY\"，角色英文名字以醒目的现代无衬线字体排列，右下角极小\"ChenLin\"署名。\n\n9:16竖版，超精密连续曲线，真实人物体积与二维地图之间的视觉转换。\n\n【角色】随机选择：\n芙宁娜、甘雨、胡桃、流萤、蕾姆、零二、汉库克、帕瓦、蕾洁、蒂法、2B、春丽、雷电将军、八重神子、卡芙卡、约尔、娜美、不知火舞。\n\n每次仅选择一名角色，不混合角色特征。\n\n【角色】随机选择：\n\n芙宁娜、甘雨、胡桃、流萤、蕾姆、零二、汉库克、帕瓦、蕾洁、蒂法、2B、春丽、雷电将军、八重神子、卡芙卡、约尔、娜美、不知火舞。\n\n每次仅选择一名角色，不混合角色特征。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ax7db7dx-experimental-topographic-map-cos-character-poster"
  },
  {
    "id": "poster_3",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "迷幻先锋电影海报设计",
    "titleEn": "Psychedelic Avant-Garde Movie Poster Design",
    "prompt": "[Your subject, visual concept and composition], psychedelic avant-garde cinema poster, experimental retro-futurist graphic design, analog photographic collage, [Primary color] and [Secondary color] color fields, deep [Accent color] and [Shadow color] duotone imagery, oversized distorted geometric typography, bold chromatic contrasts, unconventional editorial composition, authentic offset printing textures, subtle halftone grain, visible vertical and horizontal paper folds, worn paper edges, condensed cinematic credit blocks, provocative visual hierarchy, underground European art-house cinema aesthetic, sophisticated collectible movie poster",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/6nkgaa4b-psychedelic-avant-garde-movie-poster-design"
  },
  {
    "id": "poster_4",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "超现实主义粗野主义电影海报，配半色调拼贴",
    "titleEn": "Surrealist Brutalist Cinema Poster With Halftone Collage",
    "prompt": "[Your subject, surreal concept and composition], surrealist brutalist cinema poster, experimental avant-garde editorial design, high-contrast photographic collage, [Background color] background, deep [Silhouette color] silhouettes, muted [Typography color] typography, distressed screen-print textures, coarse halftone grain, asymmetric typography placement, dramatic negative space, rough printed paper borders, sophisticated visual hierarchy, enigmatic atmosphere, contemporary art-house graphic design.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/4mgcrbbr-surrealist-brutalist-cinema-poster-with-halftone-collage"
  },
  {
    "id": "poster_5",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "包豪斯几何镶嵌的极简角色海报",
    "titleEn": "Bauhaus Geometric Inlay Minimalist Character Poster",
    "prompt": "风格基调：共形剪影艺术 × 包豪斯模块构成 × 有机几何镶嵌 × 选择性三维浮雕 × 当代极简角色海报。\n\n【角色】，提取原角色最具辨识度的发型剪影、五官特征、服饰轮廓、代表色与核心身份符号，将其彻底重构为具有高度图形设计感的几何艺术形象。\n\n采用圆形、半圆、扇形、三角形、圆角矩形与自由曲面构建角色。将头发、面部、身体、服饰与配饰归纳为少量大型几何模块，通过嵌套、切割、穿插与镶嵌形成完整的人物结构。相邻色块共享轮廓边界，利用正负空间相互补全形体，使角色本身成为几何构图的一部分。\n\n五官高度符号化，使用极少量圆点、弧线、椭圆与锐利几何切面表现眼睛、鼻唇及神态。根据角色性格设计具有辨识度的标志性动作，通过几何模块的旋转、倾斜、拉伸与错位表现身体动势。\n\n采用选择性异质立体设计：绝大部分角色结构保持无描边的二维平面色块，仅选择一处最具辨识度的五官、身份配饰或标志性道具，将其转化为具有真实体积的三维几何浮雕。立体部分采用细腻哑光材质、柔和定向光照与自然接触阴影，与周围纯粹的平面图形形成鲜明的维度反差。\n\n配色完全根据角色设计，提取3–5种核心代表色，建立主色域、辅助色域、深色结构与局部强调色。通过完整的大面积纯色色块、精确的几何边界与有节奏的色彩分布建立视觉秩序。立体元素延续角色原有配色，仅通过材质与光影产生差异。\n\n9:16竖版极简艺术海报，根据角色剪影与动作设计非对称构图。背景采用纯净的单色色场，局部几何形体与背景共享边界，利用留白、嵌套和边缘裁切强化正负空间关系。\n\n整体呈现精确、克制、俏皮而富有先锋设计感的现代几何艺术质感。二维色面纯净平整，三维浮雕细腻柔和，以极少量视觉元素形成强烈的形态、尺度、色彩与维度反差。\n\n将微型V形猫耳符号隐蔽融入几何模块的交界处，右下角极小手写「voxCAT」，末尾一枚青金石蓝色圆点。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/c9269zxj-bauhaus-geometric-inlay-minimalist-character-poster"
  },
  {
    "id": "poster_6",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "几何切片错位波普角色肖像海报",
    "titleEn": "Geometric Sliced Pop Character Portrait Poster",
    "prompt": "【角色】，保留最具辨识度的发型、发色、瞳色、服饰轮廓与关键配饰，重新构建为几何切片与色彩错位的现代欧美扁平肖像海报。\n\nGeometric Fragmentation × Abstract Pop Portrait × Color Blocking × Modernist Cartoon × Optical Surrealism。\n\n9:16 竖版，极具视觉冲击力的近距离半身肖像，人物面部与上半身占据画面约85%，头部轻微侧转，眼睛平静地望向画面外侧。\n\n角色整体被数条平滑的水平曲线与斜向几何切面分割成五至七层连续色彩切片，每层切片产生轻微水平错位与悬浮间隙。\n\n切片之间露出隐藏的彩色内层、几何星星、微型太阳、眼睛符号、彩虹与抽象花朵，形成具有空间层次的超现实视觉结构。\n\n人物的眼睛、鼻子、嘴唇与头发依然维持完整的视觉识别关系，所有切片共同组成同一张清晰的角色面孔。采用纯粹图形化、无伤口、无解剖细节的抽象设计。\n\n角色一只手轻轻托住最下方的色彩切片，仿佛正在重新排列自己的肖像。\n\n采用高纯度钴蓝、玫红、亮橙、柠檬黄、浅紫与奶油白配色，每个切面拥有独立色彩，利用相邻色块制造强烈视觉节奏。\n\n背景为单一高饱和纯色，少量几何圆环与细线辅助构图。整体具有现代设计展览海报、先锋矢量艺术与迷幻波普的视觉气质。\n\n右下角极小“ChenLin”签名与青金石蓝小圆点。\n\n角色池（随机选择一名）：2B、卡芙卡、黄泉、艾达·王、雷电将军、黑天鹅、夜兰、零二。\n\n每次仅选择一名角色，不混合不同角色特征。独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/vnhtbv5w-geometric-sliced-pop-character-portrait-poster"
  },
  {
    "id": "poster_7",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "60 年代迷幻波普风角色贴纸海报",
    "titleEn": "60s Psychedelic Pop Character Sticker Poster",
    "prompt": "【角色】，保留标志性发型、发色、服饰剪影、代表色与身份配饰，转译为1960至1970年代复古嬉皮士迷幻波普角色海报。\n\nFlower Power × Retro Groovy Illustration × Psychedelic Pop Art × Western Flat Cartoon × Botanical Surrealism。\n\n9:16 竖版，三分之二身构图，圆润的脸部轮廓，细长弯曲的四肢，夸张蓬松的头发，极简的椭圆眼睛与柔和微笑，整体造型如同柔软的橡胶玩具。\n\n角色的头发与服装自然生长出大量巨型几何花朵，发丝逐渐变为藤蔓，衣摆转化为层叠花瓣，部分花朵拥有极简笑脸与闭合的眼睛。\n\n角色侧身坐在一朵巨大的双色雏菊中央，身体轻轻后仰，一只手托着下巴，另一只手握着一朵与自己拥有相同发色的小花。\n\n周围环绕波浪状彩虹、迷幻蝴蝶、圆形太阳、抽象叶片与漂浮花粉，所有元素使用圆角几何形状与连续曲线构成。\n\n采用复古南瓜橙、芥末黄、草莓粉、牛油果绿、奶油白与深葡萄紫配色，适当降低局部饱和度，营造温暖复古的印刷气质。\n\n大面积平涂，少量柔和渐变，粗细统一的深紫色轮廓线，轻微丝网印刷颗粒，画面饱满但层次清晰。\n\n整体像一张来自虚构音乐节的迷幻角色宣传海报。右下角极小“ChenLin”签名与青金石蓝小圆点。\n\n角色池（随机选择一名）：妮露、八重神子、爱莉希雅、丽莎、娜维娅、娜美、闻人翊悬以外的女性角色可选宵宫、罗宾。\n\n每次仅选择一名角色，不混合不同角色特征。独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/dcx5m3fm-60s-psychedelic-pop-character-sticker-poster"
  },
  {
    "id": "poster_8",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "柔软Q版角色吉祥物海报，有机剪纸卡通风",
    "titleEn": "Soft Chibi Mascot Posters, Organic Paper-Cut Style",
    "prompt": "【角色】，提取原角色最具辨识度的发型剪影、五官特征、耳朵、角、尾巴、服饰轮廓、代表色与核心身份配饰，将其重新设计为柔软、俏皮、略带怪诞感的有机极简卡通形象。\n\n风格基调：有机形态抽象（Biomorphic Abstraction）× UPA Cartoon Modern × 橡皮管卡通 × 无描边剪纸艺术 × 三阶色域构成 × 极简吉祥物设计。\n\n采用高度概括的非标准人体比例：不规则圆润大头、纤细颈部、小型躯干、夸张修长的柔软四肢。手臂与腿部如橡皮管般自然弯曲，手脚末端逐渐膨大，形成水滴、花瓣或柔软椭圆般的有机轮廓。弱化骨骼与关节结构，通过连续流畅的曲线表现身体姿态。\n\n将角色的头发、身体、服饰与配饰统一归纳为少量自由曲面、不规则圆形、柔软弧线与完整剪影色块。保留自然的不对称性与轻微稚拙感，使角色具有独立动画般的独特造型。\n\n五官采用夸张的大型椭圆眼睛、不对称眼形、偏移瞳孔、微型鼻子与极简嘴部符号。根据角色性格设计呆萌、困惑、傲娇、慵懒、狡黠或好奇的神态，主要通过眼睛形状、瞳孔方向与头部倾斜表达情绪。\n\n采用无外轮廓描边的有机色面造型，以色块边界直接定义人物结构，仅在必要的五官、服饰连接处与配饰内部使用少量同色系细线。色面完整平滑，边缘柔和流畅，呈现洁净的哑光数字剪纸质感。\n\n配色完全根据角色设计，从角色自身提取核心代表色，建立浅色、中间色与深色三个主要色阶。浅色用于背景与局部留白，中间色构成角色主体剪影，深色用于瞳孔、身份配饰与少量内部结构。整体色彩柔和统一，具有鲜明的角色专属色彩辨识度。\n\n根据角色性格与身份设计具有表现力的标志性动作，利用柔软四肢、倾斜头部、身体弧线与非对称姿态形成自然的视觉节奏。保留一至两件最具辨识度的身份配饰，周围点缀极少量与角色能力或性格相关的抽象图形符号。\n\n9:16 竖版极简角色海报，单体全身构图，主体居中，四周保留充足负空间。背景采用根据角色配色设计的浅色纯色色场，角色呈现轻盈、自由、略微悬浮的视觉状态。\n\n整体呈现柔软有机、稚拙俏皮、安静治愈而略带超现实感的现代吉祥物插画风格，以极少的视觉元素、夸张的身体比例与独特剪影建立强烈的风格辨识度。\n\n右下角极小手写「voxCAT」，末尾一枚青金石蓝色圆点。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/nz34fcqu-soft-chibi-mascot-posters-organic-paper-cut-style"
  },
  {
    "id": "poster_9",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "昼夜双色糖果配色动漫角色扁平海报",
    "titleEn": "Day & Night Candy Palette Anime Character Flat Poster",
    "prompt": "【角色】，保留标志性发型、发色、服装剪影、代表色与核心身份配饰，转译为昼夜共存、冷暖交融的梦境迷幻欧美扁平角色海报。\n\nSolar-Lunar Surrealism × Psychedelic Pop Art × Dual-Tone Character Design × Western Flat Cartoon × Celestial Geometry。\n\n9:16 竖版，正面半身肖像，人物居中，头部轻微倾斜，圆润的几何脸型，修长的肩颈与手臂，精简五官，一只眼睛轻轻闭合，另一只眼睛平静地望向镜头。\n\n一条连续流动的S形曲线从画面顶部穿过人物头发、面部与身体，将同一个角色自然划分为白昼与黑夜两种色彩状态。\n\n白昼区域使用奶油黄、珊瑚橙、蜜桃粉与明亮天蓝色，头发中漂浮着太阳、白云、飞鸟与盛开的花朵。\n\n黑夜区域使用深宝石蓝、紫罗兰、荧光青与柔和月白色，发丝之间藏着月亮、星星、彗星与闭合眼睛的云朵。\n\n角色左手托着一颗带有微笑表情的小太阳，右手托着一弯安静沉睡的新月。太阳与月亮之间通过细长的彩色轨道相互连接。\n\n昼夜元素沿着人物身体形成连续旋转的构图，局部相互渗透，避免生硬的直线分割，始终保持单一人物、完整面部与统一空间。\n\n大面积纯色平涂、轻微渐变光晕、清晰圆角几何边界、少量星芒装饰，整体具有神秘、浪漫、平衡的现代迷幻插画气质。\n\n右下角极小手写感“ChenLin”签名与青金石蓝小圆点。\n\n角色池（随机选择一名）：雷电将军、芙宁娜、甘雨、八重神子、黑天鹅、黄泉、罗宾、爱莉希雅。\n\n每次仅选择一名角色，不混合不同角色特征。独立生成9:16竖版单图，禁止拼图、宫格、分屏或拼接海报。\n\nn=5",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/qtc6zwui-day-night-candy-palette-anime-character-flat-poster"
  },
  {
    "id": "poster_10",
    "catId": "poster",
    "kind": "scene",
    "titleZh": "软团块极简风 IP 角色三表情海报",
    "titleEn": "Soft Blob Minimal IP Character Three-Expression Poster",
    "prompt": "【角色 / 动物 / IP】，保留最核心的辨识特征，包括发型轮廓、耳朵、角、尾巴、服装主结构、代表性配饰、武器或身份符号，将其转译为软团角色极简主义 × 极简吉祥物设计 × 柔软团块造型 × 轻体积平涂 × 当代节庆图形海报。\n\n将角色主体压缩成一个或少量几个柔软、圆润、蓬松的大型团块，整体轮廓简洁饱满，像云朵、棉花、泡棉或柔软糖霜。角色原本复杂的头发、衣服、毛发、披风或身体结构，统一归纳为大块圆形、椭圆形、波浪边缘和柔软凸起，但必须保留一眼可认的角色剪影。\n\n脸部极度简化，只使用圆点眼睛、短线眉毛、小鼻子、小嘴或简单张嘴形状表达情绪。四肢缩减为极细短线、圆角小手、小脚或简单几何肢体，通过身体倾斜、抬手、跳跃、坐下、探头、张嘴、叉腰等非常明确的小动作建立角色性格。\n\n根据角色设计 3 个不同姿态 / 表情的同角色变体，采用“上方两个小角色 + 下方一个较大角色”的稳定三角构图。三个角色动作明显不同，例如开心、惊讶、发呆、得意、唱歌、挥手或跳跃，使画面具有表情包与角色海报的节奏感。\n\n**配色完全根据角色设计。**从角色发色、服装、瞳色、属性与代表元素中提取 1 个核心主色，并将其转化为背景高纯度色；角色主体使用主色的高明度、奶油化或浅化版本，再加入 1 个深色用于五官、耳朵、鞋子或局部结构，1 个小面积强调色用于配饰、嘴部、徽记或身份符号。整体控制在 3–5 个颜色以内，保持明快、统一、高识别度。\n\n上色采用大面积哑光平涂 × 极轻柔和渐变 × 微弱立体阴影。团块边缘柔软，局部有非常轻的体积塑形，但整体仍以二维图形感为主。脚下加入轻微柔软落影，让角色像轻轻悬浮或站在平面上。\n\n背景采用角色主色对应的纯色大色场，并加入低对比、规则重复的小型纹样，例如方块、圆点、星星、花朵、角色徽记、猫耳、爱心或其他角色专属符号。纹样尺寸小、间距均匀，只负责增加节奏，不抢主体。\n\n可加入极少量手写短句、音乐符号、对话泡泡或节庆文字作为辅助图形，保持简洁、圆润、低信息密度。\n\n整体呈现：软团块角色 × 极简五官 × 细肢体 × 三角色表情系统 × 三角群像构图 × 高纯度单色背景 × 低对比重复纹样 × 轻柔落影。画面可爱、松弛、明快、现代，具有独立 IP、节庆贺卡、包装设计与角色周边视觉感。",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/aknvgimi-soft-blob-minimal-ip-character-three-expression-poster"
  },
  {
    "id": "art_1",
    "catId": "art",
    "kind": "scene",
    "titleZh": "70年代卷发双重曝光肖像，炭笔水墨艺术海报",
    "titleEn": "70s Curls Double Exposure Portrait, Charcoal Ink Fine Art Poster",
    "prompt": "Black-and-white fine art portrait of an elegant fictional young woman, blending high-fashion photography with expressive charcoal and ink painting. Her face is sharply focused and photographic at the center: large, intense, dark eyes with heavy lashes looking directly at the viewer, thick dramatic arched brows, a defined straight nose, and soft, full lips in a calm, neutral expression. Her voluminous, curly, voluptuous bouffant hair, styled in a vintage 1970s glamour look, sweeps dramatically across the right side of the frame, with deep black tones and soft wavy texture. A black high-neck garment merges into dark painted shadow beneath her chin. The left side of the image dissolves into abstract motion: smeared charcoal strokes, ghosted double-exposure echoes of the same curly hair, translucent gray washes, streaky horizontal and vertical brush marks, and a blurred, fading silhouette that looks like wet paint dragged across glass. Pale off-white, misty background with soft vignette and visible paper or canvas grain.\n\nStyle keywords:\n\nmixed media portrait, double exposure, charcoal and ink wash, gestural brushstrokes, motion blur, ethereal, dreamlike, ghostly, high-contrast monochrome, analog film grain, Vogue editorial photography meets abstract expressionism, fine art gallery piece, moody and sophisticated, Paolo Roversi-inspired soft focus, textured canvas, smudged graphite\n\nLighting and tone:\n\nsoft diffused studio lighting on the face, gentle highlights on the cheekbones and nose bridge, deep inky blacks in the hair and clothing, wide range of silvery grays, high dynamic range, matte finish\n\nComposition and camera:\n\nsquare 1:1 composition, centered close-up portrait, front-facing, head and shoulders, face emerging from abstract smeared shapes, asymmetrical balance with detailed realism on the right and dissolving abstraction on the left, generous negative space",
    "lang": "en",
    "aspectRatio": "1:1",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/z7upcrp9-70s-curls-double-exposure-portrait-charcoal-ink-fine-art-poster"
  },
  {
    "id": "art_2",
    "catId": "art",
    "kind": "scene",
    "titleZh": "全息蒸汽波奢华3D渲染：粉彩云朵与钞票山",
    "titleEn": "Holographic Vaporwave Luxury 3D Render: Pastel Clouds and Banknote Mountains",
    "prompt": "glossy cinematic vaporwave luxury 3D render. \"your subject here\" in a detailed opulent environment among pastel clouds, glitter sequin fabrics, holographic reflections, mountains of banknotes, sparkling light. The palette is #7B61FF, #FF6EC7, #B8F1FF, #FFD166, #2DE1A7. Iridescent chrome skin, glitter sequin fabrics, holographic reflections, pastel blue-violet sky, sparkling light flares, glossy ultra detailed 3D rendering, rich surreal luxury atmosphere --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/uufxbsxv-holographic-vaporwave-luxury-3d-render-pastel-clouds-and-banknote-mountains"
  },
  {
    "id": "art_3",
    "catId": "art",
    "kind": "scene",
    "titleZh": "丝绸褶皱化作山峦的青绿山水梦境",
    "titleEn": "Silk Folds as Blue-Green Mountain Dreamscape",
    "prompt": "東方治癒夢境 × 青綠山水 × Textile Art 纖維藝術 × Organic Surrealism 有機超現實主義。\n\n每張獨立構思一處無人棲居的東方夢境，從山川、湖泊、竹林、溪谷、水鄉或雲海中自由選取景物。\n\n以柔軟絲綢自然垂落、堆疊與舒展的形態構成連綿山脈，布料的褶皺直接形成山勢與谷地，輕薄半透明的纖維構成山間流動的雲霧。\n\n利用中國青綠山水的散點透視、虛實相生與疏密節奏組織景物，少量古典建築依山水形勢自然點綴。\n\n根據夢境自由選擇清雅的東方色彩，以柔和漫射光呈現絲綢細膩的纖維、自然垂墜感與柔潤光澤。\n\n保留開闊的視覺休息區，讓整個世界彷彿由柔軟的夢編織而成，寧靜、空靈、舒展。\n\n9:16 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=3",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/5kupev22-silk-folds-as-blue-green-mountain-dreamscape"
  },
  {
    "id": "art_4",
    "catId": "art",
    "kind": "scene",
    "titleZh": "水墨山水与印象派倒影的季节错位竖版壁纸",
    "titleEn": "Ink-Wash Snow Pavilion with Impressionist Reflections",
    "prompt": "東方治癒夢境 × Chinese Ink Painting 中國水墨 × Impressionism 印象派 × Temporal Reflection 時間錯位倒影。\n\n每張獨立抽取兩個不同的季節或時辰，構思一處無人的中國古典臨水景觀。\n\n水面之上的景物以淡墨、疏朗線條及含蓄設色描繪，利用遠山、樹木、古典建築與空白形成悠遠的東方意境。\n\n水中的倒影呈現同一處景觀在另一個季節或時辰的模樣，以印象派富有呼吸感的色彩筆觸描繪光線、花葉與自然色彩的變化。\n\n倒影中的樹木、山勢與建築保持與水面之上相對應的空間位置及反射關係。細微水波使墨色與彩色筆觸沿水面自然交融。\n\n自由安排水岸位置、觀看角度、季節反差及色彩關係，保留大片安靜的水域與空靈留白。\n\n整幅作品具有舒緩的視覺節奏，彷彿兩段不同的時光在同一場夢中相遇。\n\n9:16 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=3",
    "lang": "zh",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/cm63xhtw-ink-wash-snow-pavilion-with-impressionist-reflections"
  },
  {
    "id": "art_5",
    "catId": "art",
    "kind": "scene",
    "titleZh": "暗黑文艺复兴哥特绘画风格，适用于自定义场景",
    "titleEn": "Dark Renaissance Gothic Painting Style for Custom Scenes",
    "prompt": "[Your subject, scene and composition], Flemish Renaissance oil painting, Gothic surrealism, dramatic chiaroscuro, muted burgundy and antique gold tones, deep emerald shadows, intricate ornamental details, delicate brushwork, aged canvas texture, dreamlike symbolism, haunting elegance, museum-quality fine art, Dark Renaissance Vibes. --v 9 --thinking",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/5gtykmx6-dark-renaissance-gothic-painting-style-for-custom-scenes"
  },
  {
    "id": "art_6",
    "catId": "art",
    "kind": "scene",
    "titleZh": "彩绘玻璃教堂窗肖像",
    "titleEn": "Stained Glass Cathedral Window Portrait",
    "prompt": "[Your subject]  in the style of elaborate stained glass art, intricate leaded glass outlines, luminous jewel-toned glass fragments, ornamental geometric patterns, sapphire blue and ruby red accents, radiant golden details, translucent textured surfaces, dramatic backlighting, majestic cathedral window composition --v 9",
    "lang": "en",
    "aspectRatio": "3:4",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/qnn9ir45-stained-glass-cathedral-window-portrait"
  },
  {
    "id": "art_7",
    "catId": "art",
    "kind": "scene",
    "titleZh": "复古建筑前的五人厚涂群像",
    "titleEn": "Thick-Painted Group Portrait of Five Women in Vintage Architecture",
    "prompt": "A thick-painted illustration depicting several beautiful women posing for a group photo against a backdrop of vintage architecture. They are in various poses, some sitting, some standing, and the overall composition is bathed in shadow.",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/nbec9uzd-thick-painted-group-portrait-of-five-women-in-vintage-architecture"
  },
  {
    "id": "art_8",
    "catId": "art",
    "kind": "scene",
    "titleZh": "CRT显示器人头 Y2K故障拼贴壁纸",
    "titleEn": "CRT Monitor Head Y2K Glitch Collage Wallpaper",
    "prompt": "A surreal digital collage illustration blending retro-internet aesthetics with glitch art. The central figure is a human-like body devoid of facial features, with a vintage CRT computer monitor in place of a head. On the monitor’s screen appear Windows 95-style windows, pixelated color blocks, and an oversized white pixelated mouse cursor. The composition is permeated by glitch effects, including red-and-blue chromatic aberration, pixel displacement, horizontal screen tearing, and fragmentation. A high-contrast, deep-sea blue background contrasts with the black-and-white geometric shapes that form the figure’s body. The overall style is flat and pixelated, evoking Y2K nostalgia, vaporwave, and \"cyber-trash\" aesthetics.",
    "lang": "en",
    "aspectRatio": "9:16",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/hz6yauk8-crt-monitor-head-y2k-glitch-collage-wallpaper"
  },
  {
    "id": "art_9",
    "catId": "art",
    "kind": "scene",
    "titleZh": "流动发丝与霜感质地的珠光肖像",
    "titleEn": "Pearlescent Portrait with Flowing Hair and Frosted Texture",
    "prompt": "Open your mind, pearlescent outline European and American portraits, flowing long hair, forest crown, maximalism, pearlescent feeling, reflection, reflection, clean, ethereal, soft, large area of white space around, depth and dreamy effect, diffuse gradient, reflected light, dynamic angle, the most beautiful chaotic form, elegance, vivid colors, romanticism, brutalist design, oil painting, sfumato, impasto, shimmer, obvious frosted grain texture, thick large color block strokes",
    "lang": "en",
    "aspectRatio": "3:2",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/bjxftdvx-pearlescent-portrait-with-flowing-hair-and-frosted-texture"
  },
  {
    "id": "fantasy_1",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "1994年与人类共同生活的外星人家庭老照片",
    "titleEn": "An old photo of an alien family living among humans, 1994",
    "prompt": "Cinematic movie still. Nostalgic extraterrestrial suburban science fiction comedy. \"your subject here\". The palette is #292D2B, #426D78, #8296A0, #A17D54, #E5DCCD. Uncanny photorealistic extraterrestrial nostalgic dreamcore aesthetic, authentic 1990s American suburban visual culture, biologically convincing alien anatomy, oversized reflective obsidian eyes, intricate organic skin textures, practical creature prosthetic realism, authentic vintage casual clothing, imperfect lived-in environments, deep faded charcoal shadows, muted petroleum-blue midtones, washed denim-blue reflections, warm tobacco-brown accents, aged cream highlights, direct on-camera flash mixed with available ambient light, uneven photographic exposure, pronounced consumer-grade 35mm color negative film grain, subtle dust particles and emulsion scratches, faded analog color reproduction, slight optical softness, imperfect wide-angle snapshot perspective, spontaneous documentary-style composition, understated deadpan humor, nostalgic found-photograph atmosphere, tactile live-action photographic realism, no illustration, no cartoon, no anime, no glossy CGI, no text, no logos --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/2aqnp2gh-an-old-photo-of-an-alien-family-living-among-humans-1994"
  },
  {
    "id": "fantasy_2",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "1960年代Technicolor地中海奇幻电影剧照",
    "titleEn": "1960s Technicolor Mediterranean Fantasy Film Still",
    "prompt": "film still. Epic ancient Mediterranean fantasy adventure. \"your subject here\", magnificent believable ancient fantasy worldbuilding, original sophisticated Mediterranean-inspired design, biologically plausible organic anatomy, authentic historical material textures, exquisite practical production design, physically convincing proportions, natural imperfections, realistic environmental interaction, sophisticated cinematic composition, ultra realistic photographic detail. Color palette: #254D58, #B66B45, #D6A34F, #E9D5B3, #F7F0DF. Luminous classical photochemical contrast, deep Mediterranean-teal shadows, rich terracotta midtones, elegant amber-gold accents, warm sandstone transitions, radiant ivory-white highlights, natural Mediterranean sunlight and motivated warm oil-lamp illumination, delicate optical bloom, subtle golden photochemical halation, fine organic 65mm color negative film grain, authentic vintage Super Panavision 70 cinematography with classic spherical lens character, refined optical softness, natural depth of field, realistic atmospheric scattering, graceful highlight roll-off, sophisticated 1960s Technicolor-inspired epic film grading, seamless practical creature effects and monumental physical production design, absolute live-action photographic realism --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/ujkiwnv9-1960s-technicolor-mediterranean-fantasy-film-still"
  },
  {
    "id": "fantasy_3",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "1990年代模拟硬科幻电影剧照与工业探险者",
    "titleEn": "1990s Analog Hard Sci-Fi Film Still With Industrial Explorers",
    "prompt": "film still. Grounded industrial hard science fiction adventure. \"your subject here\", magnificent believable extraterrestrial worldbuilding, original sophisticated industrial design, biologically plausible organic anatomy, authentic mechanical and organic material textures, exquisite practical production design, physically convincing proportions, natural imperfections, realistic environmental interaction, sophisticated cinematic composition, ultra realistic photographic detail. Color palette: #242522, #686B53, #A69B80, #B95332, #DDD8C9. Dense photochemical cinematic contrast, deep graphite-black shadows, muted industrial-olive midtones, weathered limestone-beige transitions, restrained rust-orange accents, luminous mineral-white highlights, motivated geological daylight and practical industrial tungsten illumination, subtle optical bloom, delicate photochemical halation, organic Kodak Vision 500T 5279 35mm film grain, authentic 1990s ARRIFLEX 535 cinematography with Zeiss Ultra Prime spherical lens character, restrained optical softness, natural depth of field, physically accurate atmospheric scattering, smooth highlight roll-off, sophisticated industrial science fiction film grading, seamless practical prosthetic effects and miniature-based environmental integration, absolute live-action photographic realism --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/d4s4zsda-1990s-analog-hard-sci-fi-film-still-with-industrial-explorers"
  },
  {
    "id": "fantasy_4",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "黄绿色调的复古未来风外星人电影剧照",
    "titleEn": "Retro-futuristic alien film still in yellow-green",
    "prompt": "Cinematic movie still. Surreal retrofuturistic science fiction. \"your subject here\". The palette is #788C24, #A6B72D, #E6D32B, #F9DF45, #F5F2C9. Premium surreal cinematic CGI, sophisticated stylized extraterrestrial character design, oversized expressive organic facial features, hyperrealistic skin microtextures, delicate subsurface scattering, authentic tailored fabric materials, elegant mid-century retrofuturistic design, intensely saturated monochromatic yellow-green color grading, deep olive-green shadows, vibrant chartreuse midtones, rich golden-yellow accents, luminous lemon highlights, soft creamy ivory reflections, dreamlike volumetric clouds, softly diffused directional sunlight, realistic metallic reflections, delicate atmospheric haze, subtle analog photographic grain, refined editorial composition, clean visual hierarchy, uncanny yet sophisticated dreamcore atmosphere, high-end cinematic feature film quality --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/rnv7dh6i-retro-futuristic-alien-film-still-in-yellow-green"
  },
  {
    "id": "fantasy_5",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "史诗级美好年代蒸汽朋克奇幻电影剧照",
    "titleEn": "Epic Belle Epoque Steampunk Fantasy Film Still",
    "prompt": "film still. Epic Belle Epoque steampunk fantasy adventure. \"your subject here\", magnificent believable steampunk worldbuilding, original sophisticated Victorian-inspired industrial design, biologically plausible organic anatomy, authentic mechanical and organic material textures, exquisite practical production design, physically convincing proportions, natural imperfections, realistic environmental interaction, sophisticated cinematic composition, ultra realistic photographic detail. Color palette: #343D48, #527A89, #A76D48, #D3B582, #F0E2C8. Rich large-format photochemical contrast, deep iron-slate shadows, desaturated alpine-blue midtones, warm burnished-copper accents, elegant antique-brass transitions, luminous vanilla-cream highlights, natural high-altitude sunlight and motivated incandescent practical illumination, delicate optical bloom, subtle golden photochemical halation, organic Kodak Vision3 250D 65mm film grain, authentic Panavision System 65 cinematography with vintage large-format spherical lens character, refined optical softness, natural depth of field, realistic atmospheric scattering, smooth highlight roll-off, sophisticated Belle Epoque adventure film grading, seamless practical creature effects and environmental integration, absolute live-action photographic realism --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/tbqx74sd-epic-belle-epoque-steampunk-fantasy-film-still"
  },
  {
    "id": "fantasy_6",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "光之子植物叶脉微缩童话插画",
    "titleEn": "Children of Light: Miniature Leaf-Vein Fairy Tale",
    "prompt": "光之子（Sky Kid） × Botanical Skeleton Art 植物葉脈藝術 × Transmitted Light 透射光藝術 × Miniature Art 微縮藝術。\n\n每張獨立抽取一種具有獨特葉脈結構的植物，將巨大的半透明葉片轉化為光之子所處的微縮世界。\n\n保留植物葉脈真實的分岔、交錯與疏密變化，使其自然形成道路、橋樑、山谷或庇護所。\n\n一名或兩名光之子沿著葉脈探索，微小的白髮、面具與翼形斗篷形成鮮明的尺度對比。\n\n光線穿過葉片的薄膜與纖維，在人物周圍形成柔和的透射色彩。局部葉脈因光線照射而呈現細微亮度變化。\n\n根據植物的天然形態自由構思構圖、色域及人物活動，具有植物標本的精緻感與童話世界的空靈意境。\n\n2:3 直式，逐張獨立單圖。\n\n左下深藍小圓點，後接白色極細體 DeepBlue。\n\nn=3",
    "lang": "zh",
    "aspectRatio": "2:3",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/7kcryp2f-children-of-light-miniature-leaf-vein-fairy-tale"
  },
  {
    "id": "fantasy_7",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "生物朋克科幻剧照：活体飞船与外星人",
    "titleEn": "Biopunk Sci-Fi Film Still of Living Spacecraft and Aliens",
    "prompt": "film still. Epic biopunk science fiction adventure. \"your subject here\", magnificent believable extraterrestrial worldbuilding, original sophisticated bioengineered design, biologically plausible organic anatomy, authentic organic and mechanical material textures, exquisite practical production design, physically convincing proportions, natural imperfections, realistic environmental interaction, sophisticated cinematic composition, ultra realistic photographic detail. Color palette: #202B29, #526D65, #96758F, #C6A48A, #DCE5DD. Sophisticated cinematic contrast, deep forest-charcoal shadows, desaturated mineral-green midtones, elegant muted-orchid accents, warm champagne-clay transitions, luminous mist-silver highlights, soft rain-filtered daylight and motivated organic architectural illumination, delicate optical bloom, subtle highlight halation, fine organic 35mm film grain, authentic ARRI Alexa Mini LF cinematography with Cooke Anamorphic/i Full Frame lens character, refined optical softness, natural depth of field, realistic atmospheric scattering, smooth highlight roll-off, sophisticated biopunk science fiction film grading, seamless practical creature effects and environmental integration, absolute live-action photographic realism --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/6zvnqpkq-biopunk-sci-fi-film-still-of-living-spacecraft-and-aliens"
  },
  {
    "id": "fantasy_8",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "电影感科幻太空歌剧剧照",
    "titleEn": "Cinematic Sci-Fi Space Opera Film Still",
    "prompt": "film still. Epic interstellar space opera adventure. \"your subject here\", magnificent believable extraterrestrial worldbuilding, original sophisticated futuristic design, biologically plausible organic anatomy, authentic material textures, exquisite practical production design, physically convincing proportions, natural imperfections, realistic environmental interaction, sophisticated cinematic composition, ultra realistic photographic detail. Color palette: #141820, #294C86, #75869B, #B69B68, #E2E6ED. Refined large-format cinematic contrast, deep carbon-black shadows, rich cobalt-blue midtones, desaturated titanium-gray transitions, restrained champagne-gold accents, luminous platinum-white highlights, motivated planetary daylight and sophisticated practical architectural illumination, delicate optical bloom, subtle highlight halation, fine organic film grain, authentic Sony VENICE 2 cinematography with Panavision Primo 70 spherical lens character, exceptional optical clarity, natural depth of field, physically accurate atmospheric scattering, smooth highlight roll-off, sophisticated interstellar space opera film grading, seamless practical creature effects and environmental integration, absolute live-action photographic realism --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/aj2wj5ij-cinematic-sci-fi-space-opera-film-still"
  },
  {
    "id": "fantasy_9",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "哥特海事定格动画电影剧照",
    "titleEn": "Gothic Maritime Stop-Motion Movie Still",
    "prompt": "Cinematic stop-motion movie still. Gothic maritime mystery adventure. \"your subject here\". The palette is #192D35, #42666B, #8D9C94, #C17A52, #F2DDB1. Premium handcrafted cinematic stop-motion animation, sophisticated sculpted puppet characters, expressive stylized facial anatomy, meticulously constructed miniature sets, tactile painted resin surfaces, authentic woven fabric costumes, weathered handcrafted wood and stone textures, deep ocean-charcoal shadows, muted maritime teal midtones, soft mineral-gray reflections, warm terracotta-copper accents, luminous candlelit ivory highlights, practical miniature lighting, delicate volumetric mist, realistic atmospheric depth, subtle analog film grain, restrained optical halation, sophisticated cinematic color grading, beautifully imperfect artisanal craftsmanship, mature high-budget stop-motion feature film quality --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/2jnb3mf7-gothic-maritime-stop-motion-movie-still"
  },
  {
    "id": "fantasy_10",
    "catId": "fantasy",
    "kind": "character",
    "titleZh": "带古老神庙的史诗热带奇幻电影剧照",
    "titleEn": "Epic Tropical Fantasy Film Still with Ancient Temples",
    "prompt": "film still. Epic tropical mythological fantasy adventure. \"your subject here\", magnificent believable fantasy worldbuilding, original sophisticated character and environmental design, biologically plausible organic anatomy, authentic material textures, exquisite practical production design, physically convincing proportions, natural imperfections, realistic environmental interaction, sophisticated cinematic composition, ultra realistic photographic detail. Color palette: #152B24, #487D52, #9BAF78, #C49B68, #E8E5CF. Refined large-format cinematic contrast, deep rainforest-green shadows, rich jade-green midtones, muted botanical-olive transitions, warm weathered-bronze accents, luminous limestone-ivory highlights, soft tropical daylight and physically accurate foliage-filtered illumination, restrained optical bloom, delicate highlight halation, fine organic film grain, authentic ARRI Alexa 65 cinematography with Prime DNA lens character, natural optical softness, realistic depth of field, delicate atmospheric scattering, smooth highlight roll-off, sophisticated tropical fantasy film grading, seamless practical creature effects and environmental integration, absolute live-action photographic realism --ar 16:9 --v 9",
    "lang": "en",
    "aspectRatio": "16:9",
    "sourceUrl": "https://yooai.site/zh-hans/prompts/y82b95em-epic-tropical-fantasy-film-still-with-ancient-temples"
  }
]

export function filterImagePromptExamples(
  examples: readonly ImagePromptExample[],
  options: { catId: string; query: string }
): ImagePromptExample[] {
  const q = options.query.trim().toLowerCase()
  return examples.filter((item) => {
    if (options.catId !== 'all' && item.catId !== options.catId) return false
    if (!q) return true
    return item.titleZh.toLowerCase().includes(q) || item.titleEn.toLowerCase().includes(q) || item.prompt.toLowerCase().includes(q)
  })
}
