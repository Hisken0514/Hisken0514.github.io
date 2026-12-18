---
title: lib.rs 逐行註解版原始碼
order: 2
date: 2026-12-18
tags: [wasm, rust, lib.rs, 逐行註解]
summary: 場景檢視器 room.wasm 的 Rust 原始碼，每一行程式都加了中文註解（以 ▸ 開頭）。程式碼本身沒有改動，註解拿掉後與原始碼完全相同。
---

# lib.rs 逐行註解版原始碼

設計背景請先看 [Rust + WASM 3D 場景檢視器的設計原理](/wasm/rust-wasm-3d-viewer)。
所有 `▸` 開頭的行都是註解；程式碼本身一個字都沒有改。

```rust
// ▸ 這是 lib.rs 的「逐行註解版」。程式碼一個字都沒有改，只是在每一行上面加了註解，
// ▸ 所有我加的註解都以「▸」開頭。真正編譯用的檔案是 wasm/src/lib.rs。
//
// ▸ 【怎麼讀這份檔案】
// ▸   1. 先讀第 1~63 行：資料結構（場景裡有什麼、狀態存在哪）。
// ▸   2. 再讀 65~117 行：數學小工具（向量、旋轉、矩陣）。
// ▸   3. 119~357 行：App 的方法（相機、射線、點選、疊放、落地、解析檔案）。
// ▸   4. 359 行之後：給 JavaScript 呼叫的函式（每個對應 app.js 裡的 w.xxx）。
//
// ▸ 【Rust 語法速查】
// ▸   fn 名稱(參數: 型別) -> 回傳型別 { }   定義函式；最後一行沒有分號 = 回傳值
// ▸   let x = 1;        宣告變數（預設不能改）；let mut x = 1; 才能改
// ▸   &x / &mut x       借用：&x 只讀，&mut x 可以修改（不會複製，也不會搬走）
// ▸   [f32; 3]          固定長度 3 的 f32 陣列；Vec<f32> 是可以變長的陣列
// ▸   u32 / i32 / f32   32 位元：無號整數 / 有號整數 / 小數；usize 是「陣列索引」用的整數
// ▸   Option<T>         Some(值) 或 None，用來表示「可能沒有」
// ▸   match 值 { ... }   依情況分支；_ 代表「其他全部」
// ▸   struct / impl     定義資料結構 / 替它加方法（self = 這個物件本身）
// ▸   |a, b| ...        閉包（小函式）
// ▸   unsafe { }        做編譯器無法保證安全的事，由寫的人負責
// ▸   #[no_mangle] pub extern "C" fn   匯出給外部（這裡是 JavaScript）呼叫的函式

//! 倉儲室場景核心：解析 scene.bin、相機、點選、搬移、矩陣與繪製清單。
//! 不依賴任何外部 crate；JavaScript 只負責輸入事件與 WebGL 呼叫。
//! 座標沿用 Unity (左手系, Y 向上, 相機前方 +Z)。

// ▸ 引入 UnsafeCell。Rust 預設不准你隨便修改全域變數，UnsafeCell 是「我自己保證安全」的容器，
// ▸ 下面用它放全域唯一的 App。
use std::cell::UnsafeCell;

// ▸ 【旗標 flag】每個物件群組(Group)有一個整數 flags，每個二進位位元代表一種屬性。
// ▸ 用 | 把旗標組合起來，用 & 檢查有沒有某個旗標。
// ▸ FIXED = 1（二進位 000001）：固定不能搬，例如牆上的鐘。
const FIXED: u32 = 1;
// ▸ SUPPORT = 2（000010）：可以當「支撐面」，別的東西能放在它上面，例如棧板、紙箱、桌子。
const SUPPORT: u32 = 2;
// ▸ CARRY = 4（000100）：搬它的時候，要連它上面的東西一起搬。
const CARRY: u32 = 4;
// ▸ RACK = 8（001000）：料架。東西放回料架時保留原本的層高，不會掉到地板。
const RACK: u32 = 8;
// ▸ CYL_RACK = 16（010000）：鋼瓶架（舊場景用的，判斷式還保留著）。
const CYL_RACK: u32 = 16;
// ▸ ROOM = 32（100000）：房間本體（牆、地板、天花板），不能被選取也不能搬。
const ROOM: u32 = 32;

// ▸ 繪製清單每個項目佔 20 個 float：索引起點、索引數量、材質編號、是否高亮，再加 16 個模型矩陣。
// ▸ usize 是「陣列大小/索引」專用的整數型別。
const DRAW_STRIDE: usize = 20; // first, count, material, highlight, model[16]

// ▸ type 是取別名。V3 = 3 個 f32 的陣列，用來表示 (x, y, z) 的位置或方向。
// ▸ f32 是 32 位元浮點數（小數）。
type V3 = [f32; 3];
// ▸ M4 = 16 個 f32 = 4×4 矩陣。column-major（欄優先）：陣列裡先放第 0 欄的 4 個數，再放第 1 欄……
type M4 = [f32; 16]; // column-major

// ▸ Mesh = 一個「零件」的網格資料。
// ▸ first：它的三角形索引在全域索引陣列 inds 裡的起點；count：索引數量（三角形數 × 3）；
// ▸ lo / hi：零件在自己座標下的包圍盒（AABB）最小角與最大角，點選時用來快速排除。
struct Mesh { first: u32, count: u32, lo: V3, hi: V3 }
// ▸ #[derive(Clone, Copy)]：讓 Group 能像數字一樣被複製，傳來傳去不會被「搬走」。
#[derive(Clone, Copy)]
// ▸ Group = 一個可以搬移的物件（例如一個噸桶加上它的標籤）。
// ▸ pivot：原始位置（重設擺設時回到這裡）；flags：上面的旗標；
// ▸ pos：目前位置；yaw：目前相對於原位的旋轉角度（度）。
struct Group { pivot: V3, flags: u32, pos: V3, yaw: f32 } // pos/yaw = 目前狀態
// ▸ Inst（instance）= 一個零件的擺放資料：它屬於哪個 group、用哪個 mesh、哪個材質 mat，
// ▸ 以及場景一開始的世界位置 pos 和旋轉 yaw。
struct Inst { group: usize, mesh: usize, mat: u32, pos: V3, yaw: f32 }

// ▸ #[derive(Default)]：自動產生 App::default()，所有欄位都是 0 / 空 / false。
#[derive(Default)]
// ▸ App = 整個場景的狀態都放這裡。
struct App {
    // ▸ mats：所有材質攤平成一長串數字，每個材質 11 個值（顏色 3、金屬度、平滑度、自發光 3、貼圖編號、貼圖縮放 2）。
    // ▸ Vec<f32> 是「可以長大的 f32 陣列」。
    mats: Vec<f32>, // 每個材質 11 個值
    // ▸ meshes：所有零件的網格資訊。
    meshes: Vec<Mesh>,
    // ▸ groups：所有可搬移的物件。
    groups: Vec<Group>,
    // ▸ insts：所有零件的擺放。
    insts: Vec<Inst>,
    // ▸ verts：所有頂點攤平，每個頂點 8 個 float（位置 3、法線 3、貼圖座標 2）。
    verts: Vec<f32>,
    // ▸ inds：所有三角形的頂點索引。
    inds: Vec<u32>,
    // ▸ draw：每一幀重新產生的「繪製清單」，JS 照這份清單去畫。
    draw: Vec<f32>,
    // ▸ view_proj：視角投影矩陣 16 個數 + 眼睛位置 3 個數，共 19 個。
    view_proj: Vec<f32>,
    // ▸ shadow：暫存陰影矩陣（要讓這塊記憶體活著，JS 才讀得到）。
    shadow: Vec<f32>,
    // 相機
    // ▸ eye：相機（眼睛）的世界座標。
    eye: V3,
    // ▸ yaw：水平朝向角（度）。
    yaw: f32,
    // ▸ pitch：俯仰角（度），正值 = 往下看。
    pitch: f32,
    // ▸ aspect：畫面寬 ÷ 高。
    aspect: f32,
    // ▸ bmin：相機能活動的範圍最小角。
    bmin: V3,
    // ▸ bmax：相機能活動的範圍最大角。
    bmax: V3,
    // 環繞檢視
    // ▸ orbit：是否正在「環繞檢視」模式。
    orbit: bool,
    // ▸ target：環繞的中心點（被選取物件的中心）。
    target: V3,
    // ▸ dist：相機離中心點的距離。
    dist: f32,
    // ▸ oyaw：環繞模式的水平角。
    oyaw: f32,
    // ▸ opitch：環繞模式的俯仰角。
    opitch: f32,
    // ▸ selected：目前被選取的 group 編號；-1 代表沒選。i32 是有正負號的整數。
    selected: i32,
    // 拖曳
    // ▸ drag_plane：拖曳時使用的水平面高度；手指的射線會和這個平面求交點。
    drag_plane: f32,
    // ▸ drag_off：手指按下的位置與物件位置的差（x、z），讓物件不會一按就跳到手指正下方。
    drag_off: [f32; 2],
    // ▸ drag_set：這次拖曳一起移動的 group 編號清單，第一個是主要物件。
    drag_set: Vec<usize>,
    // ▸ moved：這次拖曳有沒有真的移動過（放手時才決定要不要「落地」）。
    moved: bool,
}  // ▸ 結束：struct App

// ▸ Global：把 Option<App> 包進 UnsafeCell，變成可以放進 static 的全域容器。
// ▸ Option<App> 的意思是「有 App（Some）或還沒有（None）」。
struct Global(UnsafeCell<Option<App>>);
// wasm 單執行緒
// ▸ unsafe impl Sync：告訴編譯器「這個東西可以跨執行緒共用」。因為 WASM 只有一條執行緒，
// ▸ 不可能同時有兩個地方修改它，所以這樣宣告是安全的。
unsafe impl Sync for Global {}
// ▸ static APP：整個程式唯一的 App，一開始是 None（空的）。
static APP: Global = Global(UnsafeCell::new(None));

// ▸ app()：取得全域 App 的「可修改參考」（&'static mut = 一直活到程式結束、可以修改）。
fn app() -> &'static mut App {
    // ▸ unsafe 區塊：做編譯器無法驗證安全的事。APP.0.get() 取出內部指標；
    // ▸ get_or_insert_with(App::default)：如果還是 None 就建立一個預設 App，之後每次都回傳同一個。
    unsafe { (*APP.0.get()).get_or_insert_with(App::default) }
}  // ▸ 結束：fn app() -> &'static mut App

// ---------------------------------------------------------------- 數學
// ▸ add：向量相加，x、y、z 各自相加。
fn add(a: V3, b: V3) -> V3 { [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
// ▸ sub：向量相減（a - b）。
fn sub(a: V3, b: V3) -> V3 { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
// ▸ scale：向量乘上一個數 s（放大或縮小）。
fn scale(a: V3, s: f32) -> V3 { [a[0] * s, a[1] * s, a[2] * s] }
// ▸ dot：內積 a·b。用途：算夾角、算投影、a·a 就是長度的平方。
fn dot(a: V3, b: V3) -> f32 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
// ▸ cross：外積 a×b，得到同時垂直於 a 和 b 的向量。用來算相機的「上」方向、三角形的垂直方向。
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}  // ▸ 結束：fn cross(a: V3, b: V3) -> V3

/// Unity 的 Y 軸旋轉（角度，度）
// ▸ rot_y：把點 p 繞 Y 軸（垂直軸）旋轉 deg 度。
fn rot_y(p: V3, deg: f32) -> V3 {
    // ▸ 先把「度」轉成「弧度」，sin_cos() 一次回傳 sin 和 cos。
    let (s, c) = deg.to_radians().sin_cos();
    // ▸ 旋轉公式（Unity 左手系）：x' = x·cos + z·sin；z' = −x·sin + z·cos；y 不變。
    [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
}  // ▸ 結束：fn rot_y(p: V3, deg: f32) -> V3

// ▸ mul：4×4 矩陣相乘 a × b，回傳新矩陣。
fn mul(a: &M4, b: &M4) -> M4 {
    // ▸ r：結果矩陣，先全部填 0。
    let mut r = [0.0; 16];
    // ▸ c：第幾欄。
    for c in 0..4 {
        // ▸ row：第幾列。
        for row in 0..4 {
            // ▸ 結果的每一格 = a 的第 row 列 與 b 的第 c 欄 的內積（4 個乘積加總）。
            // ▸ k 從 0 到 3；因為是欄優先，所以位置是 k*4+row 與 c*4+k。
            r[c * 4 + row] = (0..4).map(|k| a[k * 4 + row] * b[c * 4 + k]).sum();
        }  // ▸ 結束：for row in 0..4
    }  // ▸ 結束：for c in 0..4
    // ▸ 回傳結果（Rust 最後一行沒有分號就是回傳值）。
    r
}  // ▸ 結束：fn mul(a: &M4, b: &M4) -> M4

/// 相機座標軸 (右, 上, 前)
// ▸ basis：由 yaw（水平角）與 pitch（俯仰角）算出相機的三個軸：右、上、前。
fn basis(yaw: f32, pitch: f32) -> (V3, V3, V3) {
    // ▸ sy、cy = yaw 的 sin、cos。
    let (sy, cy) = yaw.to_radians().sin_cos();
    // ▸ sp、cp = pitch 的 sin、cos。
    let (sp, cp) = pitch.to_radians().sin_cos();
    // ▸ f = 前方向：水平部分 (sin yaw·cos pitch, cos yaw·cos pitch)，垂直部分 −sin pitch。
    // ▸ pitch 為正是往下看，所以 y 是負的。
    let f = [sy * cp, -sp, cy * cp];
    // ▸ r = 右方向：只和 yaw 有關（永遠水平），所以畫面不會歪。
    let r = [cy, 0.0, -sy];
    // ▸ u = 上方向 = 前 × 右（左手系下的外積順序）。
    let u = cross(f, r);
    // ▸ 回傳 (右, 上, 前)。
    (r, u, f)
}  // ▸ 結束：fn basis(yaw: f32, pitch: f32) -> (V3,…

// ▸ view：視圖矩陣。把世界座標轉成「以相機為原點、相機朝前」的座標。
// ▸ 前三欄放相機的 右/上/前 三個軸，最後一欄放平移量 −(軸·眼睛位置)。
fn view(eye: V3, r: V3, u: V3, f: V3) -> M4 {
    [
        r[0], u[0], f[0], 0.0, r[1], u[1], f[1], 0.0, r[2], u[2], f[2], 0.0,
        -dot(r, eye), -dot(u, eye), -dot(f, eye), 1.0,
    ]  // ▸ 結束：
}  // ▸ 結束：fn view(eye: V3, r: V3, u: V3, f: V3) …

/// 左手系透視投影（相機前方 +Z），輸出 GL 的 -1..1 深度
// ▸ proj：透視投影矩陣（左手系，相機看 +Z 方向），輸出深度範圍 −1..1（WebGL 的規定）。
// ▸ tan_half_y = 垂直半視角的 tan 值。near/far = 最近、最遠看得到的距離。
fn proj(tan_half_y: f32, aspect: f32, near: f32, far: f32) -> M4 {
    // ▸ fy = 1 / tan(半視角)：焦距縮放，視角越小東西看起來越大。
    let fy = 1.0 / tan_half_y;
    // ▸ m：先全部 0 的矩陣。
    let mut m = [0.0; 16];
    // ▸ m[0]：水平縮放 = fy / aspect。畫面越寬，水平要縮小，才不會被拉伸變形。
    m[0] = fy / aspect;
    // ▸ m[5]：垂直縮放 = fy。
    m[5] = fy;
    // ▸ m[10]：把 near..far 的距離壓進 −1..1 的深度。
    m[10] = (far + near) / (far - near);
    // ▸ m[11] = 1：讓輸出的 w 等於 z（離相機的距離）。GPU 之後自動除以 w，就產生「近大遠小」。
    m[11] = 1.0;
    // ▸ m[14]：深度的平移項，和 m[10] 搭配。
    m[14] = -2.0 * far * near / (far - near);
    // ▸ 回傳矩陣。
    m
}  // ▸ 結束：fn proj(tan_half_y: f32, aspect: f32, …

// ▸ impl App { ... }：以下都是 App 的方法。self 就是這個 App；&self 只讀，&mut self 可以修改。
impl App {
    /// 直向手機時加大垂直視角，避免左右看得太窄
    // ▸ tan_half：回傳「垂直半視角的 tan 值」，會依畫面寬高比調整。
    fn tan_half(&self) -> f32 {
        // ▸ base：預設垂直視角 62° 的一半 = 31° 的 tan。
        let base = 31f32.to_radians().tan();
        // ▸ want_h：希望水平視角至少約 60°（半角 30°）的 tan。
        let want_h = 30f32.to_radians().tan();
        // ▸ 取 max(base, want_h ÷ aspect)：直向手機 aspect < 1，右邊那項變大，垂直視角就加大，左右才不會看太窄；
        // ▸ 再用 min 限制半角最多 45°（總視角 90°），避免魚眼。
        base.max(want_h / self.aspect).min(45f32.to_radians().tan())
    }  // ▸ 結束：fn tan_half(&self) -> f32

    // ▸ camera：回傳 (眼睛位置, 右, 上, 前)。環繞模式和一般模式算法不同。
    fn camera(&self) -> (V3, V3, V3, V3) {
        // ▸ 如果在環繞檢視中：
        if self.orbit {
            // ▸ 用環繞的角度 oyaw / opitch 算出三個軸。
            let (r, u, f) = basis(self.oyaw, self.opitch);
            // ▸ 眼睛位置 = 中心點 − 前方向 × 距離（從中心點往後退 dist 公尺）。
            // ▸ let mut 表示這個變數之後可以修改。
            let mut eye = sub(self.target, scale(f, self.dist));
            // ▸ x、y、z 三個軸各自處理：
            for i in 0..3 {
                // ▸ 把眼睛位置限制在房間範圍（往外多留 0.15 m）內，避免鑽到牆外。
                eye[i] = eye[i].clamp(self.bmin[i] - 0.15, self.bmax[i] + 0.15);
            }  // ▸ 結束：for i in 0..3
            // ▸ 回傳環繞模式的相機。
            (eye, r, u, f)
        } else {  // ▸ 否則（上面的條件不成立時）
            // ▸ 一般模式：用 yaw / pitch 算軸。
            let (r, u, f) = basis(self.yaw, self.pitch);
            // ▸ 眼睛就是 self.eye。
            (self.eye, r, u, f)
        }  // ▸ 結束：} else
    }  // ▸ 結束：fn camera(&self) -> (V3, V3, V3, V3)

    /// 畫面座標 (NDC) -> 世界射線
    // ▸ ray：把螢幕上的點 (nx, ny)（皆為 −1..1，左下 −1，右上 +1）轉成 3D 空間的一條射線。回傳 (起點, 方向)。
    fn ray(&self, nx: f32, ny: f32) -> (V3, V3) {
        // ▸ 取得相機。
        let (eye, r, u, f) = self.camera();
        // ▸ t = 垂直半視角的 tan 值。
        let t = self.tan_half();
        // ▸ 方向 d = 前 + 右 × (nx·t·aspect) + 上 × (ny·t)。螢幕偏右多少，視線就往右偏多少。
        let d = add(f, add(scale(r, nx * t * self.aspect), scale(u, ny * t)));
        // ▸ l = d 的長度（內積開根號）。
        let l = dot(d, d).sqrt();
        // ▸ 回傳 (眼睛位置, 長度為 1 的方向)。
        (eye, scale(d, 1.0 / l))
    }  // ▸ 結束：fn ray(&self, nx: f32, ny: f32) -> (V3…

    /// 物件群組目前的世界位置與角度
    // ▸ inst_world：算出一個零件「現在」的世界位置與旋轉角（因為所屬 group 可能被搬過、轉過）。
    fn inst_world(&self, i: &Inst) -> (V3, f32) {
        // ▸ 取出它所屬的 group。& 是「借用」，只看不拿走。
        let g = &self.groups[i.group];
        // ▸ local = 零件原始位置 − group 原始位置，也就是零件相對於 group 原點的偏移。
        let local = sub(i.pos, g.pivot);
        // ▸ 世界位置 = group 目前位置 + 偏移（跟著 group 的 yaw 旋轉）；角度 = 零件自己的 yaw + group 的 yaw。
        (add(g.pos, rot_y(local, g.yaw)), i.yaw + g.yaw)
    }  // ▸ 結束：fn inst_world(&self, i: &Inst) -> (V3,…

    // ▸ bounds_of：算一個 group 目前的世界包圍盒（AABB），回傳 (最小角, 最大角)。
    fn bounds_of(&self, gi: usize) -> (V3, V3) {
        // ▸ lo 起始設成「最大的數」，這樣第一個點一定會取代它。
        let mut lo = [f32::MAX; 3];
        // ▸ hi 起始設成「最小的數」。
        let mut hi = [f32::MIN; 3];
        // ▸ 走訪屬於 gi 的每個零件（filter 篩選）。
        for i in self.insts.iter().filter(|i| i.group == gi) {
            // ▸ 這個零件的網格資訊。
            let m = &self.meshes[i.mesh];
            // ▸ 它現在的世界位置與角度。
            let (p, yaw) = self.inst_world(i);
            // ▸ 包圍盒有 8 個角；c 的三個位元（0..7）決定 x、y、z 各取最小或最大。
            for c in 0..8 {
                // ▸ 依位元取出角點座標：位元為 0 取 lo，為 1 取 hi。
                let corner = [
                    if c & 1 == 0 { m.lo[0] } else { m.hi[0] },
                    if c & 2 == 0 { m.lo[1] } else { m.hi[1] },
                    if c & 4 == 0 { m.lo[2] } else { m.hi[2] },
                ];  // ▸ 結束：let corner =
                // ▸ 把角點旋轉後加上位置，得到它的世界座標 w。
                let w = add(p, rot_y(corner, yaw));
                // ▸ x、y、z 各自：
                for k in 0..3 {
                    // ▸ lo 取較小值。
                    lo[k] = lo[k].min(w[k]);
                    // ▸ hi 取較大值。
                    hi[k] = hi[k].max(w[k]);
                }  // ▸ 結束：for k in 0..3
            }  // ▸ 結束：for c in 0..8
        }  // ▸ 結束：for i in self.insts.iter().filter(|i| …
        // ▸ 回傳 (最小角, 最大角)。
        (lo, hi)
    }  // ▸ 結束：fn bounds_of(&self, gi: usize) -> (V3,…

    // ▸ （上面的 /// 是文件註解。）
    /// 回傳 (群組, 距離)；房間本體也會擋住視線
    // ▸ pick：點選。給螢幕座標，回傳最近命中的 (group 編號, 距離)，沒打到就是 None。
    // ▸ Option<…> 是「有 Some(值) 或沒有 None」。
    fn pick(&self, nx: f32, ny: f32) -> Option<(usize, f32)> {
        // ▸ 射線：起點 o、方向 d。
        let (o, d) = self.ray(nx, ny);
        // ▸ best：目前找到最近的命中，一開始是 None。
        let mut best: Option<(usize, f32)> = None;
        // ▸ 逐一檢查每個零件。
        for i in &self.insts {
            // ▸ 零件的網格資訊。
            let m = &self.meshes[i.mesh];
            // ▸ 零件的世界位置與角度。
            let (p, yaw) = self.inst_world(i);
            // ▸ 把射線起點換到零件的「本地座標」（先平移再反向旋轉）。這樣包圍盒和三角形都不用旋轉，運算簡單很多。
            let lo_ = rot_y(sub(o, p), -yaw);
            // ▸ 射線方向也換到本地座標。
            let ld = rot_y(d, -yaw);
            // ▸ 第一關：先測射線有沒有穿過零件的包圍盒（slab 法），沒穿過就不必檢查它的幾千個三角形。
            // AABB
            // ▸ t0、t1 = 射線進入、離開包圍盒的距離範圍。t1 上限取「目前最近命中的距離」，比它遠的不用看。
            let (mut t0, mut t1) = (0.0f32, best.map_or(f32::MAX, |b| b.1));
            // ▸ 對 x、y、z 三組平面各算一次：
            for k in 0..3 {
                // ▸ inv = 1 ÷ 方向分量（這個軸每走 1 單位射線要走多遠）。
                let inv = 1.0 / ld[k];
                // ▸ 射線碰到這個軸「最小面」的距離（盒子往外放大 0.005 m 避免漏判）。
                let a = (m.lo[k] - 0.005 - lo_[k]) * inv;
                // ▸ 射線碰到這個軸「最大面」的距離。
                let b = (m.hi[k] + 0.005 - lo_[k]) * inv;
                // ▸ 進入時間 = 各軸「較早碰到」中最晚的那個。
                t0 = t0.max(a.min(b));
                // ▸ 離開時間 = 各軸「較晚碰到」中最早的那個。
                t1 = t1.min(a.max(b));
            }  // ▸ 結束：for k in 0..3
            // ▸ 如果進入時間 > 離開時間，表示射線根本沒穿過盒子。
            if t0 > t1 {
                // ▸ 跳過這個零件，換下一個。
                continue;
            }  // ▸ 結束：if t0 > t1
            // ▸ vert：小函式（閉包），給頂點編號 n 回傳它的位置。每個頂點存 8 個 float，所以起點是 n × 8。
            let vert = |n: u32| {
                let s = n as usize * 8;
                [self.verts[s], self.verts[s + 1], self.verts[s + 2]]
            };  // ▸ 結束：let vert = |n: u32|
            // ▸ 這個零件的三角形索引範圍。
            let range = m.first as usize..(m.first + m.count) as usize;
            // ▸ 每 3 個索引 = 一個三角形，逐個檢查。
            for tri in self.inds[range].chunks_exact(3) {
                // ▸ a = 三角形第一個頂點。
                let a = vert(tri[0]);
                // ▸ e1 = 第二個頂點 − 第一個頂點（一條邊）。
                let e1 = sub(vert(tri[1]), a);
                // ▸ e2 = 第三個頂點 − 第一個頂點（另一條邊）。
                let e2 = sub(vert(tri[2]), a);
                // ▸ pv = 射線方向 × e2。以下是 Möller–Trumbore 射線與三角形相交演算法。
                let pv = cross(ld, e2);
                // ▸ det = e1 · pv（行列式）。
                let det = dot(e1, pv);
                // ▸ det 接近 0 代表射線和三角形平行，不可能打到。
                if det.abs() < 1e-9 {
                    // ▸ 跳過這個三角形。
                    continue;
                }  // ▸ 結束：if det.abs() < 1e-9
                // ▸ tv = 射線起點到三角形第一個頂點的向量。
                let tv = sub(lo_, a);
                // ▸ u = 命中點在三角形上的第一個重心座標。
                let u = dot(tv, pv) / det;
                // ▸ u 不在 0..1 之間，表示打在三角形外面。
                if !(0.0..=1.0).contains(&u) {
                    // ▸ 跳過。
                    continue;
                }  // ▸ 結束：if !(0.0..=1.0).contains(&u)
                // ▸ q = tv × e1。
                let q = cross(tv, e1);
                // ▸ v = 第二個重心座標。
                let v = dot(ld, q) / det;
                // ▸ v < 0 或 u + v > 1 也表示打在三角形外面。
                if v < 0.0 || u + v > 1.0 {
                    // ▸ 跳過。
                    continue;
                }  // ▸ 結束：if v < 0.0 || u + v > 1.0
                // ▸ t = 射線起點到命中點的距離。
                let t = dot(e2, q) / det;
                // ▸ t 要大於 0.02（在前方、不要貼太近），而且比目前最佳更近，才更新。
                if t > 0.02 && best.map_or(true, |b| t < b.1) {
                    // ▸ 記錄新的最佳：(這個零件所屬的 group, 距離)。
                    best = Some((i.group, t));
                }  // ▸ 結束：if t > 0.02 && best.map_or(true, |b| t…
            }  // ▸ 結束：for tri in self.inds[range].chunks_exa…
        }  // ▸ 結束：for i in &self.insts
        // ▸ 回傳最近的命中（或 None）。
        best
    }  // ▸ 結束：fn pick(&self, nx: f32, ny: f32) -> Op…

    // ▸ （上面的 /// 是文件註解。）
    /// 放在 base 上、需要跟著一起搬的物件
    // ▸ riders：找出「搬 base 時要跟著一起動」的所有 group（base 自己、它上面的東西、再上面的東西……）。
    fn riders(&self, base: usize) -> Vec<usize> {
        // ▸ set 先放入 base。vec![…] 建立 Vec。
        let mut set = vec![base];
        // ▸ k = 目前檢查到 set 的第幾個（會邊檢查邊加入新成員）。
        let mut k = 0;
        // ▸ 只要還有沒檢查的成員就繼續。
        while k < set.len() {
            // ▸ 取出要檢查的 group 編號 b。
            let b = set[k];
            // ▸ k 往後移一格。
            k += 1;
            // ▸ b 的旗標。
            let flags = self.groups[b].flags;
            // ▸ 如果 b 沒有 CARRY 旗標（不能載東西）：
            if flags & CARRY == 0 {
                // ▸ 不用找它上面的東西，檢查下一個成員。
                continue;
            }  // ▸ 結束：if flags & CARRY == 0
            // ▸ b 的包圍盒 (lo, hi)。
            let (lo, hi) = self.bounds_of(b);
            // ▸ 檢查場景裡每個 group（編號 gi）：
            for gi in 0..self.groups.len() {
                // ▸ 已經在 set 裡，或是固定物件／房間，就跳過。
                if set.contains(&gi) || self.groups[gi].flags & (FIXED | ROOM) != 0 {
                    // ▸ 跳過。
                    continue;
                }  // ▸ 結束：if set.contains(&gi) || self.groups[gi…
                // ▸ gi 的包圍盒 (l, h)。
                let (l, h) = self.bounds_of(gi);
                // ▸ gi 包圍盒中心的 x、z。
                let (cx, cz) = ((l[0] + h[0]) * 0.5, (l[2] + h[2]) * 0.5);
                // ▸ inside = 中心落在 b 的平面範圍（x、z）之內。
                let inside = cx > lo[0] && cx < hi[0] && cz > lo[2] && cz < hi[2];
                // ▸ above = 「在上面」的判斷：
                let above = if flags & CYL_RACK != 0 {
                    // ▸ 鋼瓶架：只要東西底部低於架子頂部，就算放在架子裡。
                    l[1] < hi[1]
                } else {  // ▸ 否則（上面的條件不成立時）
                    // ▸ 一般物件：底部高於 b 底部 0.08 m 以上、且低於 b 頂部 + 0.12 m，才算疊在它上面。
                    l[1] > lo[1] + 0.08 && l[1] < hi[1] + 0.12
                };  // ▸ 結束：} else
                // ▸ 又在範圍內又在上面：
                if inside && above {
                    // ▸ 加入 set。之後迴圈會輪到它，繼續找它上面的東西，所以可以疊好幾層。
                    set.push(gi);
                }  // ▸ 結束：if inside && above
            }  // ▸ 結束：for gi in 0..self.groups.len()
        }  // ▸ 結束：while k < set.len()
        // ▸ 回傳整組要一起動的 group。
        set
    }  // ▸ 結束：fn riders(&self, base: usize) -> Vec<u…

    // ▸ clamp_to_room：限制這次的位移量 dx、dz，讓主物件的包圍盒不會超出房間。&mut f32 = 可以直接修改呼叫者傳進來的數字。
    fn clamp_to_room(&self, dx: &mut f32, dz: &mut f32) {
        // ▸ 取主物件（drag_set 的第一個）的包圍盒。
        let (lo, hi) = self.bounds_of(self.drag_set[0]);
        // ▸ dx 夾在 [−2.99 − 最小 x, 2.99 − 最大 x] 之間。*dx 是「取出參考指向的值」。房間 x 範圍約 ±3 m。
        *dx = dx.max(-2.99 - lo[0]).min(2.99 - hi[0]);
        // ▸ dz 同理，z 範圍約 ±2.5 m。
        *dz = dz.max(-2.49 - lo[2]).min(2.49 - hi[2]);
    }  // ▸ 結束：fn clamp_to_room(&self, dx: &mut f32, …

    // ▸ （上面的 /// 是文件註解。）
    /// 放手後落到下方的支撐面或地板
    // ▸ settle：放手後讓物件「落地」，掉到下面的支撐面或地板。
    fn settle(&mut self) {
        // ▸ 主物件的編號。
        let base = self.drag_set[0];
        // ▸ 主物件的包圍盒。
        let (lo, hi) = self.bounds_of(base);
        // ▸ 主物件的中心 x、z。
        let (cx, cz) = ((lo[0] + hi[0]) * 0.5, (lo[2] + hi[2]) * 0.5);
        // ▸ floor：目前找到的「腳下平面高度」，預設是地板 0。
        let mut floor = 0.0f32;
        // ▸ 檢查每個 group：
        for gi in 0..self.groups.len() {
            // ▸ 它的旗標。
            let flags = self.groups[gi].flags;
            // ▸ 屬於這次搬動的集合、或不是支撐面／料架，就跳過。
            if self.drag_set.contains(&gi) || flags & (SUPPORT | RACK) == 0 {
                // ▸ 跳過。
                continue;
            }  // ▸ 結束：if self.drag_set.contains(&gi) || flag…
            // ▸ 它的包圍盒。
            let (l, h) = self.bounds_of(gi);
            // ▸ 主物件的中心在它的平面範圍內，代表主物件在它「上方」。
            if cx > l[0] && cx < h[0] && cz > l[2] && cz < h[2] {
                // ▸ （下面那行的說明：）
                // 料架上保留原本的層高
                // ▸ 料架：保留主物件原本的底部高度 lo[1]（不改變層高）；其他支撐面：用它的頂面高度 h[1]。
                let top = if flags & RACK != 0 { lo[1] } else { h[1] };
                // ▸ 腳下平面取最高的那個。
                floor = floor.max(top);
            }  // ▸ 結束：if cx > l[0] && cx < h[0] && cz > l[2]…
        }  // ▸ 結束：for gi in 0..self.groups.len()
        // ▸ dy = 腳下平面高度 − 主物件底部高度，也就是要上升或下降多少。
        let dy = floor - lo[1];
        // ▸ 差距超過 4 mm 才調整（避免微小抖動）。
        if dy.abs() > 0.004 {
            // ▸ 對集合內每個 group：
            for &g in &self.drag_set {
                // ▸ y 座標加上 dy，一起落下。
                self.groups[g].pos[1] += dy;
            }  // ▸ 結束：for &g in &self.drag_set
        }  // ▸ 結束：if dy.abs() > 0.004
    }  // ▸ 結束：fn settle(&mut self)

    // ▸ update_matrices：每一幀算出「視角投影矩陣」和「繪製清單」，給 JS 去畫。
    fn update_matrices(&mut self) {
        // ▸ 取相機。
        let (eye, r, u, f) = self.camera();
        // ▸ vp = 投影矩陣 × 視圖矩陣：把世界座標直接轉成螢幕上的裁切座標。near=0.05、far=40。
        let vp = mul(&proj(self.tan_half(), self.aspect, 0.05, 40.0), &view(eye, r, u, f));
        // ▸ 清空 view_proj。
        self.view_proj.clear();
        // ▸ 放入 vp 的 16 個數。
        self.view_proj.extend_from_slice(&vp);
        // ▸ 再放眼睛位置 3 個數（JS 用它算高光）。
        self.view_proj.extend_from_slice(&eye);

        // ▸ 清空上一幀的繪製清單。
        self.draw.clear();
        // ▸ 對每個零件：
        for i in &self.insts {
            // ▸ 零件的網格資訊。
            let m = &self.meshes[i.mesh];
            // ▸ 零件目前的世界位置與角度。
            let (p, yaw) = self.inst_world(i);
            // ▸ 角度的 sin、cos，用來組旋轉矩陣。
            let (s, c) = yaw.to_radians().sin_cos();
            // ▸ hl = 如果這個零件所屬的 group 正被選取，就是 1.0（JS 會把它畫成亮橘色），否則 0.0。
            let hl = if i.group as i32 == self.selected { 1.0 } else { 0.0 };
            // ▸ 先放 4 個數：索引起點、索引數量、材質編號、是否高亮。
            self.draw.extend_from_slice(&[m.first as f32, m.count as f32, i.mat as f32, hl]);
            // ▸ 再放 16 個數 = 模型矩陣（欄優先）：繞 Y 軸旋轉 + 平移。
            // ▸ 第 0 欄 (c,0,−s,0)、第 1 欄 (0,1,0,0)、第 2 欄 (s,0,c,0)、第 3 欄 (位置,1)。
            self.draw.extend_from_slice(&[
                c, 0.0, -s, 0.0, 0.0, 1.0, 0.0, 0.0, s, 0.0, c, 0.0, p[0], p[1], p[2], 1.0,
            ]);  // ▸ 結束：self.draw.extend_from_slice(&
        }  // ▸ 結束：for i in &self.insts
    }  // ▸ 結束：fn update_matrices(&mut self)

    // ▸ load：解析 scene.bin 這份二進位檔，填滿 App。成功回傳 true。d 是檔案的所有位元組。
    fn load(&mut self, d: &[u8]) -> bool {
        // ▸ o = 目前讀到第幾個位元組。
        let mut o = 0usize;
        // ▸ next：小函式（閉包），每呼叫一次讀 4 個位元組組成一個整數，然後 o 往後移 4。
        let mut next = || {
            // ▸ from_le_bytes：用「小端序」把 4 個位元組組成 u32。
            let v = u32::from_le_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]);
            // ▸ 往後移 4 個位元組。
            o += 4;
            // ▸ 回傳讀到的值。
            v
        };  // ▸ 結束：let mut next = ||
        // ▸ 檔案開頭要是魔術數字 0x314E4353（ASCII 的 "SCN1"），不是就代表檔案不對。
        if next() != 0x314E_4353 {
            // ▸ 不是我們的格式，回傳 false。
            return false;
        }  // ▸ 結束：if next() != 0x314E_4353
        // ▸ 接著讀 3 個數量：材質數、零件（mesh）數、group 數。
        let (nmat, nmesh, ngroup) = (next() as usize, next() as usize, next() as usize);
        // ▸ 再讀 3 個數量：零件擺放（instance）數、頂點數、索引數。
        let (ninst, nvert, nidx) = (next() as usize, next() as usize, next() as usize);
        // ▸ 巨集 f!()：讀一個 u32，並把它的「位元」直接當成 float 解讀（f32::from_bits）。檔案裡的小數就是這樣存的。
        macro_rules! f { () => { f32::from_bits(next()) } }
        // ▸ 讀 nmat 個材質：
        for _ in 0..nmat {
            // ▸ 每個材質 11 個值：
            for k in 0..11 {
                // ▸ 讀一個 4 位元組的值。
                let v = next();
                // ▸ 第 8 個值是貼圖編號（整數，可以是 −1 代表沒貼圖），轉成 i32 再轉 f32；其他都是真正的小數。
                self.mats.push(if k == 8 { v as i32 as f32 } else { f32::from_bits(v) });
            }  // ▸ 結束：for k in 0..11
        }  // ▸ 結束：for _ in 0..nmat
        // ▸ 讀 nmesh 個零件網格：
        for _ in 0..nmesh {
            // ▸ 索引起點、索引數量。
            let (first, count) = (next(), next());
            // ▸ 包圍盒最小角（3 個 float）。
            let lo = [f!(), f!(), f!()];
            // ▸ 包圍盒最大角。
            let hi = [f!(), f!(), f!()];
            // ▸ 存進 meshes。
            self.meshes.push(Mesh { first, count, lo, hi });
        }  // ▸ 結束：for _ in 0..nmesh
        // ▸ 讀 ngroup 個物件群組：
        for _ in 0..ngroup {
            // ▸ 原始位置 pivot（3 個 float）。
            let pivot = [f!(), f!(), f!()];
            // ▸ 旗標。
            let flags = next();
            // ▸ 存進 groups；目前位置 pos 一開始等於原位，旋轉 yaw 是 0。
            self.groups.push(Group { pivot, flags, pos: pivot, yaw: 0.0 });
        }  // ▸ 結束：for _ in 0..ngroup
        // ▸ 讀 ninst 個零件擺放：
        for _ in 0..ninst {
            // ▸ 所屬 group、使用的 mesh、材質編號。
            let (group, mesh, mat) = (next() as usize, next() as usize, next());
            // ▸ 原始世界位置。
            let pos = [f!(), f!(), f!()];
            // ▸ 原始旋轉角。
            let yaw = f!();
            // ▸ 存進 insts。
            self.insts.push(Inst { group, mesh, mat, pos, yaw });
        }  // ▸ 結束：for _ in 0..ninst
        // ▸ 讀所有頂點：共 nvert × 8 個 float，收集成 Vec。
        self.verts = (0..nvert * 8).map(|_| f!()).collect();
        // ▸ 讀所有索引：共 nidx 個整數。
        self.inds = (0..nidx).map(|_| next()).collect();
        // ▸ 全部成功，回傳 true。
        true
    }  // ▸ 結束：fn load(&mut self, d: &[u8]) -> bool
}  // ▸ 結束：impl App

// ▸ （下面開始是「給 JavaScript 呼叫」的函式。）
// ---------------------------------------------------------------- 給 JS 的介面
// ▸ #[no_mangle]：不要改函式的名字（編譯器通常會改名），JS 才找得到 w.alloc。
#[no_mangle]
// ▸ pub extern "C"：公開、用 C 的呼叫方式，這是 WASM 匯出函式的標準寫法。
// ▸ alloc(len)：在 WASM 記憶體裡預留 len 個位元組，回傳位址，JS 會把檔案內容寫進這個位置。
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    // ▸ 建立容量 len 的位元組陣列。
    let mut v = Vec::<u8>::with_capacity(len);
    // ▸ 取得這塊記憶體的位址。
    let p = v.as_mut_ptr();
    // ▸ mem::forget：叫 Rust「不要在函式結束時釋放它」，因為 JS 還要往裡面寫資料。
    std::mem::forget(v);
    // ▸ 回傳位址給 JS。
    p
}  // ▸ 結束：pub extern "C" fn alloc(len: usize) ->…

// ▸ （文件註解：說明呼叫的前提。）
/// # Safety
/// ptr 必須來自 alloc(len) 且內容已寫滿
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ load(ptr, len)：JS 把 scene.bin 寫進 alloc 配好的記憶體後，呼叫它來解析。回傳 1 成功、0 失敗。
// ▸ unsafe：因為要處理原始指標，編譯器無法驗證，由我們保證 ptr 確實來自 alloc。
pub unsafe extern "C" fn load(ptr: *mut u8, len: usize) -> u32 {
    // ▸ 把那塊記憶體重新包成 Vec（取回所有權；函式結束時會自動釋放，因為已經解析完了）。
    let data = Vec::from_raw_parts(ptr, len, len);
    // ▸ 取得全域 App。
    let a = app();
    // ▸ 一開始沒有選取任何物件。
    a.selected = -1;
    // ▸ 畫面比例先暫設 1.0。
    a.aspect = 1.0;
    // ▸ 呼叫上面的 App::load 解析，bool 轉成 u32（true=1、false=0）回傳。
    a.load(&data) as u32
}  // ▸ 結束：pub unsafe extern "C" fn load(ptr: *mu…

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ set_view：設定相機位置與角度（JS 用來設定起始視角、「回原點」、跳到某個物件前面）。
pub extern "C" fn set_view(x: f32, y: f32, z: f32, yaw: f32, pitch: f32) {
    let a = app();
    // ▸ 眼睛位置。
    a.eye = [x, y, z];
    // ▸ 水平角。
    a.yaw = yaw;
    // ▸ 俯仰角。
    a.pitch = pitch;
}  // ▸ 結束：pub extern "C" fn set_view(x: f32, y: …

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ set_bounds：設定相機能活動的範圍（來自 meta.json 的 bounds）。
pub extern "C" fn set_bounds(x0: f32, y0: f32, z0: f32, x1: f32, y1: f32, z1: f32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 最小角。
    a.bmin = [x0, y0, z0];
    // ▸ 最大角。
    a.bmax = [x1, y1, z1];
}  // ▸ 結束：pub extern "C" fn set_bounds(x0: f32, …

/// 每一幀：走動 (strafe, forward, up 皆為 -1..1) 並重算矩陣
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ frame：JS 每一幀都呼叫一次。
// ▸ dt = 這一幀經過的秒數、aspect = 寬高比、strafe 左右、forward 前後、up 上下（皆 −1..1）。
pub extern "C" fn frame(dt: f32, aspect: f32, strafe: f32, forward: f32, up: f32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 記下寬高比，最小 0.1 避免除以 0。
    a.aspect = aspect.max(0.1);
    // ▸ 只有「非環繞」模式才會走動。
    if !a.orbit {
        // ▸ yaw 的 sin、cos。
        let (s, c) = a.yaw.to_radians().sin_cos();
        // ▸ v = 移動向量。用 yaw 把「右/前」轉成世界方向：x = cos·strafe + sin·forward；z = −sin·strafe + cos·forward；y 直接用 up。
        let mut v = [c * strafe + s * forward, up, -s * strafe + c * forward];
        // ▸ l = v 的長度。
        let l = dot(v, v).sqrt();
        // ▸ 斜向（同時前進又平移）時長度會超過 1，
        if l > 1.0 {
            // ▸ 把它縮回長度 1，避免斜走比較快。
            v = scale(v, 1.0 / l);
        }  // ▸ 結束：if l > 1.0
        // ▸ 新位置 = 眼睛 + v × 1.4（走路速度，公尺/秒）× dt。
        let p = add(a.eye, scale(v, 1.4 * dt));
        // ▸ x、y、z 各自：
        for i in 0..3 {
            // ▸ 夾在活動範圍內，寫回眼睛位置。
            a.eye[i] = p[i].clamp(a.bmin[i], a.bmax[i]);
        }  // ▸ 結束：for i in 0..3
    }  // ▸ 結束：if !a.orbit
    // ▸ 最後重算矩陣與繪製清單。
    a.update_matrices();
}  // ▸ 結束：pub extern "C" fn frame(dt: f32, aspec…

/// 拖曳畫面轉視角（單位：度）
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ look：JS 傳來「手指滑了多少度」，轉動視角。
pub extern "C" fn look(dx: f32, dy: f32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 環繞模式：
    if a.orbit {
        // ▸ 水平角直接加 dx。
        a.oyaw += dx;
        // ▸ 俯仰角加 dy，限制在 −15..85 度。
        a.opitch = (a.opitch + dy).clamp(-15.0, 85.0);
    } else {  // ▸ 否則（上面的條件不成立時）
        // 手指往哪邊滑，視線就往哪邊轉
        // ▸ 一般模式：yaw 加 dx（手指往右滑，視線往右轉）。
        a.yaw += dx;
        // ▸ pitch 加 dy 並限制在 ±85 度，避免翻過頭。
        a.pitch = (a.pitch + dy).clamp(-85.0, 85.0);
    }  // ▸ 結束：} else
}  // ▸ 結束：pub extern "C" fn look(dx: f32, dy: f3…

/// 雙指縮放 / 滾輪，>1 代表拉近
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ zoom：雙指縮放或滑鼠滾輪。factor > 1 代表拉近。
pub extern "C" fn zoom(factor: f32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 環繞模式：
    if a.orbit {
        // ▸ 距離 ÷ factor（拉近就是距離變小），限制在 0.35..4.5 m。
        a.dist = (a.dist / factor).clamp(0.35, 4.5);
    } else {  // ▸ 否則（上面的條件不成立時）
        // ▸ 一般模式：取目前「前方」向量。
        let (_, _, f) = basis(a.yaw, a.pitch);
        // ▸ 往前移動 (factor − 1) × 2 公尺。
        let p = add(a.eye, scale(f, (factor - 1.0) * 2.0));
        // ▸ x、y、z 各自：
        for i in 0..3 {
            // ▸ 夾在活動範圍內。
            a.eye[i] = p[i].clamp(a.bmin[i], a.bmax[i]);
        }  // ▸ 結束：for i in 0..3
    }  // ▸ 結束：} else
}  // ▸ 結束：pub extern "C" fn zoom(factor: f32)

/// 點選；回傳群組編號，-1 表示沒點到物件
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ tap：點選。回傳被選到的 group 編號，沒點到物件回傳 −1。
pub extern "C" fn tap(nx: f32, ny: f32) -> i32 {
    // ▸ 取 App。
    let a = app();
    // ▸ match：看 pick 的結果，分情況處理。
    a.selected = match a.pick(nx, ny) {
        // ▸ 有命中 Some((g, _))、而且那個 group 不是房間（旗標沒有 ROOM）→ 選取 g。
        Some((g, _)) if a.groups[g].flags & ROOM == 0 => g as i32,
        // ▸ 其他情況（沒打到、或打到牆壁地板）→ −1（取消選取）。
        _ => -1,
    };  // ▸ 結束：a.selected = match a.pick(nx, ny)
    // ▸ 回傳目前的選取編號。
    a.selected
}  // ▸ 結束：pub extern "C" fn tap(nx: f32, ny: f32…

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ deselect：取消選取。
pub extern "C" fn deselect() {
    // ▸ 直接改全域 App 的 selected。
    app().selected = -1;
}  // ▸ 結束：pub extern "C" fn deselect()

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ is_movable：這個 group 可不可以搬？回傳 1 或 0。
pub extern "C" fn is_movable(g: i32) -> u32 {
    // ▸ 取 App。
    let a = app();
    // ▸ 編號有效（≥ 0），而且旗標沒有 FIXED 也沒有 ROOM 才可以搬。
    (g >= 0 && a.groups[g as usize].flags & (FIXED | ROOM) == 0) as u32
}  // ▸ 結束：pub extern "C" fn is_movable(g: i32) -…

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ set_orbit：進入／離開環繞檢視。on=1 進入。
pub extern "C" fn set_orbit(on: u32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 要有選取的物件才能進入環繞。
    a.orbit = on != 0 && a.selected >= 0;
    // ▸ 進入環繞的話，要先算出初始的角度與距離：
    if a.orbit {
        // ▸ 選取物件的包圍盒。
        let (lo, hi) = a.bounds_of(a.selected as usize);
        // ▸ 環繞中心 = 包圍盒中心。
        a.target = scale(add(lo, hi), 0.5);
        // ▸ 包圍盒的大小（長寬高）。
        let size = sub(hi, lo);
        // ▸ 距離 = 盒對角線長度 × 1.5，限制在 0.7..3.5 m，大物件退遠一點、小物件靠近一點。
        a.dist = (dot(size, size).sqrt() * 1.5).clamp(0.7, 3.5);
        // ▸ d = 從眼睛指向中心的向量。
        let d = sub(a.target, a.eye);
        // ▸ oyaw = 目前眼睛看向中心的水平角（atan2 反正切，再轉成度），這樣進入環繞時畫面不會突然轉向。
        a.oyaw = d[0].atan2(d[2]).to_degrees();
        // ▸ opitch = 對應的俯仰角，限制在 5..60 度。
        a.opitch = (-d[1]).atan2((d[0] * d[0] + d[2] * d[2]).sqrt()).to_degrees().clamp(5.0, 60.0);
    }  // ▸ 結束：if a.orbit
}  // ▸ 結束：pub extern "C" fn set_orbit(on: u32)

/// 開始拖曳：射線需打在目前選取的物件上才會成功
// ▸ （上面的 /// 是文件註解。）
#[no_mangle]
// ▸ drag_begin：手指按下準備拖曳。要按在目前選取的物件上才成功（回傳 1），否則回傳 0。
pub extern "C" fn drag_begin(nx: f32, ny: f32) -> u32 {
    // ▸ 取 App。
    let a = app();
    // ▸ 沒選取、或選取的物件不能搬：
    if a.selected < 0 || is_movable(a.selected) == 0 {
        // ▸ 回傳 0（失敗）。
        return 0;
    }  // ▸ 結束：if a.selected < 0 || is_movable(a.sele…
    // ▸ sel = 選取的 group 編號。
    let sel = a.selected as usize;
    // ▸ 做一次點選。let Some(..) = .. else { return 0 }：沒打到任何東西就直接回傳 0。
    let Some((g, t)) = a.pick(nx, ny) else { return 0 };
    // ▸ 找出選取物件和它上面所有要跟著動的東西。
    let set = a.riders(sel);
    // ▸ 打到的東西不在這組裡，代表手指沒按在選取物件上：
    if !set.contains(&g) {
        // ▸ 回傳 0。
        return 0;
    }  // ▸ 結束：if !set.contains(&g)
    // ▸ 再取一次射線。
    let (o, d) = a.ray(nx, ny);
    // ▸ hit = 命中點 = 起點 + 方向 × 距離。
    let hit = add(o, scale(d, t));
    // ▸ 拖曳平面的高度 = 命中點的高度。之後手指移動，就在這個水平面上找對應位置。
    a.drag_plane = hit[1];
    // ▸ drag_off = 物件位置 − 命中點（只看 x、z）。
    a.drag_off = [a.groups[sel].pos[0] - hit[0], a.groups[sel].pos[2] - hit[2]];
    // ▸ 記住這次要一起動的 group。
    a.drag_set = set;
    // ▸ 還沒有移動過。
    a.moved = false;
    // ▸ 回傳 1（成功）。
    1
}  // ▸ 結束：pub extern "C" fn drag_begin(nx: f32, …

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ drag_move：手指拖動中，每次移動都呼叫。
pub extern "C" fn drag_move(nx: f32, ny: f32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 沒有在拖曳就不用處理：
    if a.drag_set.is_empty() {
        // ▸ 直接結束。
        return;
    }  // ▸ 結束：if a.drag_set.is_empty()
    // ▸ 目前手指位置的射線。
    let (o, d) = a.ray(nx, ny);
    // ▸ t = 射線和「水平面」相交的距離：(平面高度 − 起點高度) ÷ 方向的 y 分量。
    let t = (a.drag_plane - o[1]) / d[1];
    // ▸ t 不是有限的數（射線和平面平行）、在後方、或超過 12 m：
    if !t.is_finite() || t <= 0.0 || t > 12.0 {
        // ▸ 忽略這次移動。
        return;
    }  // ▸ 結束：if !t.is_finite() || t <= 0.0 || t > 1…
    // ▸ 主物件編號。
    let base = a.drag_set[0];
    // ▸ 目標 x = 交點 x + 偏移；減去目前位置 = 這次要移動的量 dx。
    let mut dx = o[0] + d[0] * t + a.drag_off[0] - a.groups[base].pos[0];
    // ▸ z 同理，得到 dz。
    let mut dz = o[2] + d[2] * t + a.drag_off[1] - a.groups[base].pos[2];
    // ▸ 限制 dx、dz，不要把物件推出房間。&mut 把兩個變數交給函式去修改。
    a.clamp_to_room(&mut dx, &mut dz);
    // ▸ 對集合內每個 group：
    for k in 0..a.drag_set.len() {
        // ▸ 取出編號。
        let g = a.drag_set[k];
        // ▸ x 加上 dx。
        a.groups[g].pos[0] += dx;
        // ▸ z 加上 dz。（y 不變，所以物件不會被拖得升降。）
        a.groups[g].pos[2] += dz;
    }  // ▸ 結束：for k in 0..a.drag_set.len()
    // ▸ 標記「真的移動過了」。
    a.moved = true;
}  // ▸ 結束：pub extern "C" fn drag_move(nx: f32, n…

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ drag_end：手指放開。
pub extern "C" fn drag_end() {
    // ▸ 取 App。
    let a = app();
    // ▸ 有拖曳、而且真的移動過：
    if !a.drag_set.is_empty() && a.moved {
        // ▸ 呼叫 settle，讓物件落到下方的平面或地板。
        a.settle();
    }  // ▸ 結束：if !a.drag_set.is_empty() && a.moved
    // ▸ 清空集合，結束這次拖曳。
    a.drag_set.clear();
}  // ▸ 結束：pub extern "C" fn drag_end()

/// 旋轉選取物件（連同上面的東西）
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ rotate_selected：把選取的物件（連同上面的東西）轉 deg 度。
pub extern "C" fn rotate_selected(deg: f32) {
    // ▸ 取 App。
    let a = app();
    // ▸ 沒選取或不能搬就不處理：
    if a.selected < 0 || is_movable(a.selected) == 0 {
        // ▸ 直接結束。
        return;
    }  // ▸ 結束：if a.selected < 0 || is_movable(a.sele…
    // ▸ 找出一起旋轉的 group。
    let set = a.riders(a.selected as usize);
    // ▸ 取主物件的包圍盒。
    let (lo, hi) = a.bounds_of(set[0]);
    // ▸ c = 包圍盒中心，當作旋轉的軸心。
    let c = scale(add(lo, hi), 0.5);
    // ▸ 對集合內每個 group：
    for &g in &set {
        // ▸ p = 目前位置。
        let p = a.groups[g].pos;
        // ▸ r = 把 p 繞著軸心 c 轉 deg 度後的位置（先減軸心、旋轉、再加回軸心）。
        let r = add(c, rot_y(sub(p, c), deg));
        // ▸ 更新 x、z（高度 y 不變）。
        a.groups[g].pos = [r[0], p[1], r[2]];
        // ▸ 它自己的朝向也加上 deg。
        a.groups[g].yaw += deg;
    }  // ▸ 結束：for &g in &set
}  // ▸ 結束：pub extern "C" fn rotate_selected(deg:…

#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ reset_layout：重設擺設，所有 group 回到原位。
pub extern "C" fn reset_layout() {
    // ▸ 對每個 group（iter_mut = 可以修改的走訪）：
    for g in app().groups.iter_mut() {
        // ▸ 位置回到原始位置。
        g.pos = g.pivot;
        // ▸ 旋轉角歸零。
        g.yaw = 0.0;
    }  // ▸ 結束：for g in app().groups.iter_mut()
}  // ▸ 結束：pub extern "C" fn reset_layout()

/// 由天花板燈具向下看的陰影矩陣
// ▸ （上面的 /// 是文件註解。）
#[no_mangle]
// ▸ shadow_matrix：JS 為每盞燈呼叫一次，取得「從這盞燈往下看」的矩陣，用來產生陰影貼圖。回傳 float 陣列的位址。
pub extern "C" fn shadow_matrix(x: f32, y: f32, z: f32) -> *const f32 {
    // ▸ 取 App。
    let a = app();
    // ▸ m = 投影 × 視圖。投影：半視角 70°（總共 140° 廣角）、比例 1:1、near 0.12、far 8。
    // ▸ 視圖：眼睛在燈的位置；右=(1,0,0)、上=(0,0,1)、前=(0,−1,0)，也就是朝正下方看。
    let m = mul(
        &proj(70f32.to_radians().tan(), 1.0, 0.12, 8.0),
        &view([x, y, z], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0]),
    );  // ▸ 結束：let m = mul
    // ▸ 把矩陣存進 a.shadow，讓這塊記憶體一直存在（JS 稍後才會來讀）。
    a.shadow = m.to_vec();
    // ▸ 回傳這塊記憶體的位址。
    a.shadow.as_ptr()
}  // ▸ 結束：pub extern "C" fn shadow_matrix(x: f32…

// ▸ 【以下 8 個函式】把各個 Vec 的「位址」或「長度」交給 JS。
// ▸ JS 用 new Float32Array(w.memory.buffer, 位址, 長度) 就能直接讀 WASM 的記憶體，不必複製，很快。
#[no_mangle]
// ▸ 頂點資料（位址）。
pub extern "C" fn verts_ptr() -> *const f32 { app().verts.as_ptr() }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 頂點資料（float 個數）。
pub extern "C" fn verts_len() -> usize { app().verts.len() }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 三角形索引（位址）。
pub extern "C" fn inds_ptr() -> *const u32 { app().inds.as_ptr() }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 三角形索引（個數）。
pub extern "C" fn inds_len() -> usize { app().inds.len() }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 材質資料（位址）。
pub extern "C" fn mats_ptr() -> *const f32 { app().mats.as_ptr() }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 繪製清單（位址）。
pub extern "C" fn draw_ptr() -> *const f32 { app().draw.as_ptr() }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 繪製清單有幾個項目 = 總 float 數 ÷ 20。
pub extern "C" fn draw_count() -> usize { app().draw.len() / DRAW_STRIDE }
#[no_mangle]  // ▸ 匯出給 JS 呼叫
// ▸ 視角投影矩陣 + 眼睛位置（位址）。
pub extern "C" fn view_ptr() -> *const f32 { app().view_proj.as_ptr() }
```
