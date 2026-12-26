export interface Point {
  x: number
  y: number
}

export type PaperSize = 'a4' | 'letter' | 'a3' | 'tabloid'

export interface CaptureCrop {
  x: number
  y: number
  width: number
  height: number
}

export interface FingerHole {
  id: string
  x: number
  y: number
  radius: number
  rotation?: number
  shape?: CutoutShape
  width?: number
  height?: number
  depth_override?: number | null
  bin_override?: boolean
  disabled?: boolean
}

export type CutoutShape = 'circle' | 'cylinder' | 'scoop' | 'square' | 'rectangle' | 'filleted_rectangle' | 'pinch' | 'lift'

export interface Polygon {
  id: string
  points: Point[]
  label: string
  finger_holes: FingerHole[]
  interior_rings: Point[][]
  // mm the outer edge stands above the paper; the outline itself stays as traced
  height_mm?: number | null
}

export interface HeightPreview {
  // null when the photo has no lens data and no distance was entered
  camera_distance_mm: number | null
  camera_distance_source: 'photo' | 'entered' | null
  polygons: Polygon[]
  sizes_mm: Record<string, [number, number]>
  error: string | null
}

export interface TextLabel {
  id: string
  text: string
  x: number
  y: number
  font_size: number
  rotation: number
  emboss: boolean
  depth: number
}

export interface Layout {
  bin_config: BinConfig
  polygons: Polygon[]
  text_labels: TextLabel[]
}

export interface PhotoWarning {
  code: string
  message: string
}

export interface Session {
  id: string
  name: string | null
  description: string | null
  tags: string[]
  created_at: string | null
  original_image_path: string | null
  original_image_width: number | null
  original_image_height: number | null
  capture_crop: CaptureCrop | null
  corrected_image_path: string | null
  mask_image_path: string | null
  corners: Point[] | null
  detected_corners: Point[] | null
  station_id: string | null
  paper_size: PaperSize | null
  scale_factor: number | null
  focal_length_35mm: number | null
  photo_warnings: PhotoWarning[] | null
  polygons: Polygon[] | null
  stl_path: string | null
  layout: Layout | null
}

export interface SessionSummary {
  id: string
  name: string | null
  description: string | null
  tags: string[]
  created_at: string | null
  thumbnail_url: string | null
  tool_count: number
  has_stl: boolean
}

export interface UploadResponse {
  session_id: string
  image_url: string
  detected_corners: Point[] | null
  image_width: number | null
  image_height: number | null
  corner_source: 'detected' | 'station' | 'none'
  station_id: string | null
  station_suggestion: PhotoStationSuggestion | null
}

export interface CornersResponse {
  corrected_image_url: string
  scale_factor: number
  warnings: PhotoWarning[]
  station: PhotoStation | null
}

export interface PhotoStation {
  id: string
  name: string
  image_width: number
  image_height: number
  image_path: string | null
  capture_crop: CaptureCrop | null
  paper_size: PaperSize
  corners: Point[]
  detected_corners: Point[] | null
  created_at: string | null
  updated_at: string | null
  last_used_at: string | null
}

export type PhotoStationMatchStatus = 'exact' | 'near' | 'far'

export interface PhotoStationSuggestion {
  station: PhotoStation
  match_status: PhotoStationMatchStatus
  width_delta_percent: number
  height_delta_percent: number
  max_corner_drift_px: number | null
  max_corner_drift_percent: number | null
  max_side_change_percent: number | null
  warnings: string[]
}

export interface PhotoStationSuggestionsResponse {
  suggestions: PhotoStationSuggestion[]
  station_count: number
}

export interface RedetectCornersResponse {
  corners: Point[]
}

export interface ReuseCornersResponse {
  corners: Point[]
  paper_size: PaperSize
  suggestion: PhotoStationSuggestion
}

export interface TraceResponse {
  polygons: Polygon[]
  mask_url: string | null
}

export interface GenerateResponse {
  stl_url: string
  stl_urls?: string[]
  threemf_url?: string
  split_count?: number
  zip_url?: string | null
  insert_stl_url?: string | null
  warning?: string | null
}

export interface BinDefaults {
  grid_x: number
  grid_y: number
  height_units: number
  magnets: boolean
  magnet_diameter: number
  magnet_depth: number
  magnet_corners_only: boolean
  stacking_lip: boolean
  rim_units: number
  wall_thickness: number
  cutout_depth: number
  cutout_clearance: number
  cutout_chamfer: number
  insert_enabled: boolean
  insert_height: number
  insert_clearance: number
  half_grid_base: boolean
  partial_bins: boolean
  partial_bins_values: boolean[]
  partial_bins_connect: boolean
  partial_bins_retain_wall: boolean
  bed_size: number
}

/** One layer of bin settings: only the values that layer sets. */
export type BinOverrides = Partial<BinDefaults>

export interface BinConfig extends BinDefaults {
  text_labels: TextLabel[]
}

// --- tool library ---

// heights in mm above the table at one place along a tool, seen from the side
export interface ProfilePoint {
  at: number // 0 to 1 along the tool
  bottom: number
  top: number
}

export interface SideProfile {
  points: ProfilePoint[]
  angle?: number | null
}

export interface ToolShapeInfo {
  source: 'model' | 'side'
  height_mm: number
  profile: ProfilePoint[] | null
}

export interface ToolShapeView {
  section: ProfilePoint[]
  length_mm: number
  angle: number
  height_mm: number
  map: string // png data url, dark where the tool touches the table
  map_box: [number, number, number, number] // x, y, width, height in tool mm
}

export type ModelUp = 'x' | '-x' | 'y' | '-y' | 'z' | '-z'
export type ModelUnit = 'mm' | 'cm' | 'in' | 'm'

export interface ToolModelResult {
  tool_id: string
  height_mm: number
  up: ModelUp
  match: number | null
  scale: number
  warnings: string[]
}

export interface SidePhotoResult {
  profile: SideProfile
  height_mm: number
  image_width: number
  image_height: number
  // from mm along the tool and mm above the table to photo pixels
  photo_transform: AffineMatrix
  length_mm: number
  warnings: string[]
  photo: string // data url every browser can show
}

export interface Tool {
  id: string
  name: string
  points: Point[]
  finger_holes: FingerHole[]
  interior_rings: Point[][]
  smoothed: boolean
  smooth_level: number
  /** Full thickness lying as traced, table to highest point; null when not measured. */
  height_mm: number | null
  source_session_id: string | null
  image_context: ToolImageContext | null
  category: string | null
  drawer: string | null
  tags: string[]
  project_ids: string[]
  review_status: string | null
  needs_cleanup: boolean
  shape?: ToolShapeInfo | null
  // from the photo to the tool. a tool without a photo has one too once it was moved
  source_image_transform?: AffineMatrix | null
  created_at: string | null
}

export type AffineMatrix = [number, number, number, number, number, number]

export interface ToolImageContext {
  image_url: string
  image_width: number
  image_height: number
  origin_x_mm: number
  origin_y_mm: number
  scale_factor: number
  transform: AffineMatrix
}

export interface ToolSummary {
  id: string
  name: string
  created_at: string | null
  point_count: number
  points: Point[]
  interior_rings: Point[][]
  smoothed: boolean
  smooth_level: number
  height_mm: number | null
  thumbnail_url: string | null
  image_transform: AffineMatrix | null
  image_context: ToolImageContext | null
  category: string | null
  drawer: string | null
  tags: string[]
  project_ids: string[]
  review_status: string | null
  needs_cleanup: boolean
  shape_source?: 'model' | 'side' | null
}

// --- projects ---

export type ProjectStatus = 'active' | 'ready_to_print' | 'printed' | 'archived'
export type ProjectHealthSeverity = 'warning' | 'error'
export type ProjectHealthCode =
  | 'missing_tool'
  | 'missing_bin'
  | 'bin_missing_project_id'
  | 'bin_project_mismatch'
  | 'outside_tool'
  | 'tool_missing_project_id'
  | 'tool_extra_project_id'

/** Position of one bin on the project drawer grid, in gridfinity units from the top-left. */
export interface ProjectBinPlacement {
  id: string
  bin_id: string
  x: number
  y: number
  rotation: number
  /** #rrggbb highlight colour, or null for the default bin colour. */
  color: string | null
  /** The placement this bin is stacked on, or null on the drawer floor. */
  on: string | null
}

/** One drawer plan inside a project: a grid plus the bins placed on it. */
export interface ProjectSketch {
  id: string
  name: string
  target_grid_x: number | null
  target_grid_y: number | null
  /** Inside height the drawer has for bins, or null for no limit. */
  target_height_mm: number | null
  /** Height the baseplate takes under the bins. */
  base_height_mm: number
  bin_layout: ProjectBinPlacement[]
  created_at: string | null
  updated_at: string | null
}

export interface BinProject {
  id: string
  name: string
  description: string | null
  status: ProjectStatus
  tool_ids: string[]
  bin_ids: string[]
  placed_tool_ids: string[]
  unplaced_tool_ids: string[]
  sketches: ProjectSketch[]
  default_bin_config: BinOverrides | null
  notes: string | null
  created_at: string | null
  updated_at: string | null
}

export interface BinProjectSummary {
  id: string
  name: string
  description: string | null
  status: ProjectStatus
  tool_count: number
  bin_count: number
  placed_count: number
  unplaced_count: number
  sketch_count: number
  created_at: string | null
  updated_at: string | null
}

export interface ProjectHealthIssue {
  code: ProjectHealthCode
  severity: ProjectHealthSeverity
  message: string
  tool_id: string | null
  bin_id: string | null
  other_project_id: string | null
  repairable: boolean
}

export interface ProjectHealthResponse {
  issues: ProjectHealthIssue[]
  repairable_count: number
  manual_count: number
}

// --- bins ---

/** Second depth beyond a straight divider, relative to the tool so it moves with it. */
export interface DepthSplit {
  angle: number // degrees from the tool's own x axis to the second-depth side
  position: number // 0-1 share of the outline's extent along that direction
  depth: number // mm
}

export interface PlacedTool {
  id: string
  tool_id: string
  name: string
  points: Point[]
  finger_holes: FingerHole[]
  interior_rings: Point[][]
  rotation: number
  depth_override?: number | null
  depth_split?: DepthSplit | null
  shaped_floor?: boolean // follow the tool's shape, if it has one; on unless turned off
}

/** One slot across a row of tools. Its length follows the tools it names. */
export interface FingerSlot {
  id: string
  tool_ids: string[] // placements in this bin
  axis: 'x' | 'y' // the way it runs
  at: number // its middle on the other axis, mm
  width?: number | null
  room?: number | null // past the first and last tool
  depth_override?: number | null
}

export interface BinData {
  id: string
  name: string | null
  project_id: string | null
  auto_size: boolean
  bin_config: BinConfig
  placed_tools: PlacedTool[]
  text_labels: TextLabel[]
  finger_slots: FingerSlot[]
  stl_path: string | null
  created_at: string | null
}

export interface BinPreviewTool {
  points: Point[]
  interior_rings: Point[][]
}

/** What stands highest above a bin's top face; negative when it all sits below. */
export interface BinStickOut {
  name: string
  mm: number
  is_label: boolean
}

export interface BinSummary {
  id: string
  name: string | null
  project_id: string | null
  created_at: string | null
  tool_ids: string[]
  tool_count: number
  has_stl: boolean
  grid_x: number
  grid_y: number
  height_units: number
  stacking_lip: boolean
  rim_units: number
  half_grid_base: boolean
  stick_out: BinStickOut | null
  /** Names of tools whose height is not filled in. */
  tools_without_height: string[]
  preview_tools: BinPreviewTool[]
}

/** Settings kept on the server, shared by every browser. */
export interface ServerSettings {
  /** Whose settings these are. */
  account: string
  bin_defaults: BinOverrides
  cutout_defaults: Partial<Record<CutoutShape, { radius: number; width?: number | null; height?: number | null }>>
  text_size: number | null
  paper_size: PaperSize | null
  cutout_shape: CutoutShape | null
  snap_enabled: boolean | null
  snap_grid: number | null
  tool_sort: 'date' | 'name' | null
  auto_grips: boolean | null
  updated_at: string | null
}

export interface AuthStatus {
  mode: 'native' | 'proxy' | 'open'
  setup_required: boolean
  authenticated: boolean
}

export interface Account {
  id: string
  email: string
  is_admin: boolean
  disabled: boolean
  created_at: string
  totp_enabled: boolean
}

export interface LoginResult {
  pending: boolean
  pending_token: string | null
  account: Account | null
}

export interface TwoFactorEnrolment {
  secret: string
  otpauth_uri: string
}

export interface BackupCodes {
  backup_codes: string[]
}

export interface CreateUserRequest {
  email: string
  password: string
  is_admin?: boolean
}
