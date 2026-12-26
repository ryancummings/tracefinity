'use client'

import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import {
  addToolsToProject,
  addBinsToProject,
  createProjectBin,
  createProjectSketch,
  deleteProjectSketch,
  getProject,
  getProjectHealth,
  listProjects,
  listBins,
  listTools,
  deleteBin,
  detachBinFromProject,
  removeToolFromProject,
  repairProject,
  updateProject,
} from '@/lib/api'
import { markNewBin } from '@/lib/newBin'
import type { BinConfig, BinProject, BinProjectSummary, BinSummary, ProjectHealthIssue, ProjectStatus, ToolSummary } from '@/types'
import { Alert } from '@/components/Alert'
import { BinConfigurator } from '@/components/BinConfigurator'
import { ConfirmModal } from '@/components/ConfirmModal'
import { SearchField } from '@/components/SearchField'
import { SelectionBar } from '@/components/SelectionBar'
import { SectionHeader } from '@/components/SectionHeader'
import { BinFoam } from '@/components/ToolPocket'
import { ToolSummaryButton, ToolSummaryItem } from '@/components/ToolSummaryItem'
import { useDeleteConfirmation } from '@/hooks/useDeleteConfirmation'
import { flushSettings } from '@/lib/settingsSync'
import { binOverrides, stackBinSettings } from '@/lib/binDefaults'
import { useSettings } from '@/hooks/useSettings'
import { projectScopedHref } from '@/lib/projectNavigation'
import {
  binLabel,
  getUniqueBinTools,
  getProjectCollections,
  projectStatusLabels,
  projectNameMap,
  toolProjectLabel,
  type ProjectToolFilter,
} from '@/lib/projectSelectors'
import { AlertTriangle, Check, ChevronDown, ChevronLeft, LayoutGrid, Loader2, Package, Plus, Trash2, Unlink, X } from 'lucide-react'

const PROJECT_SECTION_COLLAPSE_KEY = 'tracefinity.project.collapsedSections'
type ProjectSectionId = 'binDefaults' | 'projectTools' | 'linkedBins' | 'sketches'
type ProjectSectionCollapseState = Record<ProjectSectionId, boolean>

const defaultProjectSectionCollapse: ProjectSectionCollapseState = {
  binDefaults: true,
  projectTools: false,
  linkedBins: false,
  sketches: false,
}

function loadProjectSectionCollapseState(): ProjectSectionCollapseState {
  if (typeof window === 'undefined') return defaultProjectSectionCollapse
  try {
    const raw = window.localStorage.getItem(PROJECT_SECTION_COLLAPSE_KEY)
    if (!raw) return defaultProjectSectionCollapse
    return { ...defaultProjectSectionCollapse, ...JSON.parse(raw) }
  } catch {
    return defaultProjectSectionCollapse
  }
}

const TILE_GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'

function binSizeLabel(bin: BinSummary) {
  return `${bin.grid_x} × ${bin.grid_y} units, ${bin.tool_count} tool${bin.tool_count !== 1 ? 's' : ''}`
}

function CheckIcon({ selected }: { selected: boolean }) {
  return (
    <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border-2 ${selected ? 'border-accent bg-accent text-on-accent' : 'border-text-muted'}`}>
      {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
    </span>
  )
}

function SelectMark({ selected, onClick, label }: { selected: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={label}
      onClick={onClick}
      className="flex w-11 flex-shrink-0 cursor-pointer items-center justify-center self-stretch rounded-l-lg"
    >
      <CheckIcon selected={selected} />
    </button>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-elevated px-4 py-6 text-center text-sm text-text-secondary">{children}</p>
}

export default function ProjectPage() {
  const params = useParams()
  const router = useRouter()
  const projectId = params.id as string

  const [project, setProject] = useState<BinProject | null>(null)
  const [projects, setProjects] = useState<BinProjectSummary[]>([])
  const [tools, setTools] = useState<ToolSummary[]>([])
  const [bins, setBins] = useState<BinSummary[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selectedBinToolIds, setSelectedBinToolIds] = useState<Set<string>>(new Set())
  const [expandedBinIds, setExpandedBinIds] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [projectSearch, setProjectSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<ProjectToolFilter>('all')
  const [addToolsOpen, setAddToolsOpen] = useState(true)
  const [addBinsOpen, setAddBinsOpen] = useState(false)
  const [selectedExistingBinIds, setSelectedExistingBinIds] = useState<Set<string>>(new Set())
  const [importExistingBinTools, setImportExistingBinTools] = useState(false)
  const [allowReassignBins, setAllowReassignBins] = useState(false)
  const [collapsedSections, setCollapsedSections] = useState<ProjectSectionCollapseState>(loadProjectSectionCollapseState)
  const [healthIssues, setHealthIssues] = useState<ProjectHealthIssue[]>([])
  const { binDefaults } = useSettings()
  const userDefaultConfig = useMemo(() => stackBinSettings(binDefaults), [binDefaults])
  // unsaved edits, with the defaults they were made on: those can change on another device meanwhile
  const [defaultsDraft, setDefaultsDraft] = useState<{ config: BinConfig; base: BinConfig } | null>(null)
  const projectDefaultConfig = useMemo(
    () => defaultsDraft?.config ?? stackBinSettings(binDefaults, project?.default_bin_config),
    [defaultsDraft, binDefaults, project],
  )
  const [savingProjectDefaults, setSavingProjectDefaults] = useState(false)
  const [projectDefaultsStatus, setProjectDefaultsStatus] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [creatingBin, setCreatingBin] = useState(false)
  const [creatingSketch, setCreatingSketch] = useState(false)
  const { deleteTarget: deleteSketchId, requestDelete: requestSketchDelete, clearDelete: clearSketchDelete } = useDeleteConfirmation<string>()
  const { deleteTarget: deleteBinId, requestDelete: requestBinDelete, clearDelete: clearBinDelete } = useDeleteConfirmation<string>()
  const [error, setError] = useState<string | null>(null)

  // the page stays mounted when the address names another project
  const [prevProjectId, setPrevProjectId] = useState(projectId)
  if (projectId !== prevProjectId) {
    setPrevProjectId(projectId)
    setLoading(true)
    setError(null)
  }

  useEffect(() => {
    async function loadData() {
      try {
        const [p, t, b, allProjects, h] = await Promise.all([
          getProject(projectId),
          listTools(),
          listBins(),
          listProjects(),
          getProjectHealth(projectId).catch(() => null),
        ])
        const savedAddToolsOpen = window.localStorage.getItem('tracefinity.project.addToolsOpen')
        setProject(p)
        setDefaultsDraft(null)
        setProjectDefaultsStatus(null)
        setProjects(allProjects)
        setTools(t)
        setBins(b)
        setHealthIssues(h?.issues || [])
        setAddToolsOpen(p.tool_ids.length === 0 ? true : savedAddToolsOpen !== null ? savedAddToolsOpen === 'true' : true)
        setSelectedBinToolIds(new Set())
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load project')
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [projectId])

  const {
    projectToolIds,
    projectTools,
    unplacedToolIds,
    filteredProjectTools,
    projectBins,
    toolById,
    toolBins,
    existingBinOptions,
    actionableVisibleToolIds,
    availableTools,
  } = useMemo(() => getProjectCollections(project, tools, bins, {
    projectSearch,
    addToolSearch: search,
    statusFilter,
    allowReassignBins,
  }), [project, tools, bins, projectSearch, search, statusFilter, allowReassignBins])
  const projectNameById = useMemo(() => projectNameMap(projects), [projects])

  function toggleSelected(toolId: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(toolId)) next.delete(toolId)
      else next.add(toolId)
      return next
    })
  }

  function toggleBinTool(toolId: string) {
    setSelectedBinToolIds(prev => {
      const next = new Set(prev)
      if (next.has(toolId)) next.delete(toolId)
      else next.add(toolId)
      return next
    })
  }

  function toggleExpandedBin(binId: string) {
    setExpandedBinIds(prev => {
      const next = new Set(prev)
      if (next.has(binId)) next.delete(binId)
      else next.add(binId)
      return next
    })
  }

  function setAddToolsOpenPersisted(open: boolean) {
    setAddToolsOpen(open)
    window.localStorage.setItem('tracefinity.project.addToolsOpen', String(open))
  }

  function setSectionCollapsed(section: ProjectSectionId, collapsed: boolean) {
    setCollapsedSections(prev => {
      const next = { ...prev, [section]: collapsed }
      window.localStorage.setItem(PROJECT_SECTION_COLLAPSE_KEY, JSON.stringify(next))
      return next
    })
  }

  async function handleAddSelected() {
    if (!project || selected.size === 0) return
    setSaving(true)
    setError(null)
    try {
      const toolIds = Array.from(selected)
      const updated = await addToolsToProject(project.id, toolIds)
      setProject(updated)
      setTools(prev => prev.map(tool => (
        toolIds.includes(tool.id) && !tool.project_ids.includes(project.id)
          ? { ...tool, project_ids: [...tool.project_ids, project.id] }
          : tool
      )))
      setSelectedBinToolIds(prev => new Set([...Array.from(prev), ...toolIds]))
      setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to add tools')
    } finally {
      setSaving(false)
    }
  }

  async function handleProjectStatusChange(status: ProjectStatus) {
    if (!project) return
    const previous = project
    setProject({ ...project, status })
    try {
      const updated = await updateProject(project.id, { status })
      setProject(updated)
    } catch (err) {
      setProject(previous)
      setError(err instanceof Error ? err.message : 'failed to update project status')
    }
  }

  async function handleSaveProjectDefaults() {
    if (!project) return
    setSavingProjectDefaults(true)
    setError(null)
    const overrides = binOverrides(projectDefaultConfig, defaultsDraft?.base ?? userDefaultConfig)
    try {
      const updated = await updateProject(project.id, {
        default_bin_config: Object.keys(overrides).length > 0 ? overrides : null,
      })
      setProject(updated)
      setDefaultsDraft(null)
      setProjectDefaultsStatus('Project defaults saved')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save project defaults')
    } finally {
      setSavingProjectDefaults(false)
    }
  }

  async function handleClearProjectDefaults() {
    if (!project) return
    setSavingProjectDefaults(true)
    setError(null)
    try {
      const updated = await updateProject(project.id, { default_bin_config: null })
      setProject(updated)
      setDefaultsDraft(null)
      setProjectDefaultsStatus('Using your defaults')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to clear project defaults')
    } finally {
      setSavingProjectDefaults(false)
    }
  }

  async function handleRepairHealth() {
    if (!project) return
    setSaving(true)
    setError(null)
    try {
      const health = await repairProject(project.id)
      const [updated, refreshedBins, refreshedTools] = await Promise.all([getProject(project.id), listBins(), listTools()])
      setProject(updated)
      setBins(refreshedBins)
      setTools(refreshedTools)
      setHealthIssues(health.issues)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to repair project links')
    } finally {
      setSaving(false)
    }
  }

  async function handleRemoveTool(toolId: string) {
    if (!project) return
    setSaving(true)
    setError(null)
    try {
      const updated = await removeToolFromProject(project.id, toolId)
      setProject(updated)
      setTools(prev => prev.map(tool => (
        tool.id === toolId
          ? { ...tool, project_ids: tool.project_ids.filter(pid => pid !== project.id) }
          : tool
      )))
      setSelectedBinToolIds(prev => {
        const next = new Set(prev)
        next.delete(toolId)
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to remove tool')
    } finally {
      setSaving(false)
    }
  }

  async function handleCreateBin() {
    if (!project || selectedBinToolIds.size === 0) return
    setCreatingBin(true)
    setError(null)
    try {
      // the server fills in what is not sent, so it needs the latest defaults first
      await flushSettings()
      const bin = await createProjectBin(project.id, {
        name: `${project.name} bin ${projectBins.length + 1}`,
        tool_ids: Array.from(selectedBinToolIds),
      })
      markNewBin(bin.id)
      router.push(projectScopedHref(project.id, `/bins/${bin.id}`))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to create bin')
    } finally {
      setCreatingBin(false)
    }
  }

  async function handleCreateSketch() {
    if (!project) return
    setCreatingSketch(true)
    setError(null)
    try {
      const sketch = await createProjectSketch(project.id)
      router.push(`/projects/${project.id}/sketch/${sketch.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to create drawer plan')
    } finally {
      setCreatingSketch(false)
    }
  }

  async function handleDeleteSketch() {
    if (!project || !deleteSketchId) return
    setSaving(true)
    setError(null)
    try {
      await deleteProjectSketch(project.id, deleteSketchId)
      setProject({ ...project, sketches: project.sketches.filter(sketch => sketch.id !== deleteSketchId) })
      clearSketchDelete()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to delete drawer plan')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteBin() {
    if (!project || !deleteBinId) return
    setSaving(true)
    setError(null)
    try {
      await deleteBin(deleteBinId)
      setBins(prev => prev.filter(bin => bin.id !== deleteBinId))
      setProject({ ...project, bin_ids: project.bin_ids.filter(id => id !== deleteBinId) })
      clearBinDelete()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to delete bin')
    } finally {
      setSaving(false)
    }
  }

  async function handleDetachBin(binId: string) {
    if (!project) return
    setSaving(true)
    setError(null)
    try {
      const updated = await detachBinFromProject(project.id, binId)
      setProject(updated)
      setBins(prev => prev.map(bin => bin.id === binId ? { ...bin, project_id: null } : bin))
      setHealthIssues((await getProjectHealth(project.id)).issues)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to detach bin')
    } finally {
      setSaving(false)
    }
  }

  async function handleAddExistingBins() {
    if (!project || selectedExistingBinIds.size === 0) return
    setSaving(true)
    setError(null)
    try {
      const updated = await addBinsToProject(project.id, {
        bin_ids: Array.from(selectedExistingBinIds),
        import_tools: importExistingBinTools,
        allow_reassign: allowReassignBins,
      })
      const [refreshedBins, refreshedTools, health] = await Promise.all([listBins(), listTools(), getProjectHealth(project.id)])
      setProject(updated)
      setBins(refreshedBins)
      setTools(refreshedTools)
      setHealthIssues(health.issues)
      setSelectedExistingBinIds(new Set())
      setAddBinsOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to add existing bins')
    } finally {
      setSaving(false)
    }
  }

  function handleSelectVisible() {
    setSelectedBinToolIds(new Set(actionableVisibleToolIds))
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 py-4" role="status" aria-label="Loading project">
        <div className="skeleton h-8 w-56 rounded" />
        <div className={TILE_GRID}>
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-20 rounded-lg" />)}
        </div>
      </div>
    )
  }

  if (!project) {
    return (
      <div className="max-w-6xl mx-auto py-4">
        <Alert variant="error">{error || 'project not found'}</Alert>
      </div>
    )
  }

  const filtered = filteredProjectTools.length !== projectTools.length || projectSearch.trim() !== ''

  return (
    <div className="mx-auto max-w-6xl space-y-10 py-4">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <Link href="/" className="touch-target -ml-1 inline-flex items-center gap-1 rounded pr-2 text-xs text-text-secondary hover:text-accent">
            <ChevronLeft className="h-4 w-4" />
            Library
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">{project.name}</h1>
          {project.description && (
            <p className="mt-1 max-w-prose text-sm text-text-secondary">{project.description}</p>
          )}
        </div>
        <label className="flex items-center gap-2 text-xs text-text-secondary">
          Status
          <select
            value={project.status}
            onChange={e => handleProjectStatusChange(e.target.value as ProjectStatus)}
            className="field h-9 px-2 text-xs"
          >
            {Object.entries(projectStatusLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
      </header>

      {error && <Alert variant="error">{error}</Alert>}

      {healthIssues.length > 0 && (
        <section className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warning-line bg-warning-soft px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm font-semibold text-warning">
              <AlertTriangle className="h-4 w-4 flex-shrink-0" />
              {healthIssues.length} project health issue{healthIssues.length !== 1 ? 's' : ''}
            </p>
            <ul className="mt-1 space-y-0.5 text-xs text-text-primary">
              {healthIssues.slice(0, 3).map((issue, index) => (
                <li key={`${issue.code}-${issue.tool_id || issue.bin_id || index}`}>{issue.message}</li>
              ))}
              {healthIssues.length > 3 && (
                <li>{healthIssues.length - 3} more issue{healthIssues.length - 3 !== 1 ? 's' : ''}</li>
              )}
            </ul>
          </div>
          {healthIssues.some(issue => issue.repairable) && (
            <button onClick={handleRepairHealth} disabled={saving} className="btn-secondary h-9 px-3 text-xs">
              Repair links
            </button>
          )}
        </section>
      )}

      <section>
        <SectionHeader
          title="Project tools"
          count={projectTools.length}
          collapsed={collapsedSections.projectTools}
          onToggleCollapsed={() => setSectionCollapsed('projectTools', !collapsedSections.projectTools)}
        />
        {!collapsedSections.projectTools && (projectTools.length > 0 ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchField label="Search project tools" value={projectSearch} onChange={setProjectSearch} className="w-full sm:w-52" />
              {([
                ['all', 'All', projectTools.length],
                ['unplaced', 'Needs bin', project.unplaced_tool_ids.length],
                ['placed', 'Placed', project.placed_tool_ids.length],
              ] as const).map(([key, label, total]) => (
                <button
                  key={key}
                  onClick={() => setStatusFilter(key)}
                  aria-pressed={statusFilter === key}
                  className="chip"
                >
                  {label}
                  <span className="tabular-nums text-text-muted">{total}</span>
                </button>
              ))}
              <button
                onClick={() => (filtered ? handleSelectVisible() : setSelectedBinToolIds(new Set(project.tool_ids)))}
                disabled={filteredProjectTools.length === 0}
                className="btn-secondary h-8 px-3 text-xs sm:ml-auto"
              >
                {filtered ? `Select these ${actionableVisibleToolIds.length}` : 'Select all'}
              </button>
            </div>
            {selectedBinToolIds.size === 0 && (
              <p className="mb-3 text-xs text-text-secondary">Select the tools that share a bin, then create it.</p>
            )}
            {filteredProjectTools.length > 0 ? (
              <ul className={TILE_GRID}>
                {filteredProjectTools.map(tool => {
                  const isSelectedForBin = selectedBinToolIds.has(tool.id)
                  const binsForTool = toolBins.get(tool.id) || []
                  const binNames = binsForTool.map(binLabel).join(', ')
                  return (
                    <li key={tool.id} className={`card flex items-center pr-1 ${isSelectedForBin ? '!border-accent bg-accent-muted' : ''}`}>
                      <SelectMark
                        selected={isSelectedForBin}
                        onClick={() => toggleBinTool(tool.id)}
                        label={`Include ${tool.name} in the next bin`}
                      />
                      <Link
                        href={projectScopedHref(project.id, `/tools/${tool.id}`)}
                        className="min-w-0 flex-1 rounded py-2"
                      >
                        <ToolSummaryItem tool={tool}>
                          <span
                            className={`mt-0.5 block truncate text-2xs ${binNames ? 'text-text-muted' : 'font-medium text-warning'}`}
                            title={binNames || undefined}
                          >
                            {binNames ? `In ${binNames}` : 'Needs bin'}
                          </span>
                        </ToolSummaryItem>
                      </Link>
                      <button
                        onClick={() => handleRemoveTool(tool.id)}
                        data-delete-shortcut
                        disabled={saving}
                        className="btn-icon"
                        title="Remove from project"
                        aria-label={`Remove ${tool.name} from project`}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <Empty>No tools match this filter.</Empty>
            )}
            {selectedBinToolIds.size > 0 && (
              <SelectionBar count={selectedBinToolIds.size} onClear={() => setSelectedBinToolIds(new Set())}>
                <button onClick={handleCreateBin} disabled={creatingBin} className="btn-primary h-10 px-4 text-sm">
                  {creatingBin ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
                  Create bin
                </button>
              </SelectionBar>
            )}
          </>
        ) : (
          <Empty>No tools in this project yet. Add some from your library below.</Empty>
        ))}
      </section>

      <section>
        <SectionHeader
          title="Add tools"
          count={availableTools.length}
          collapsed={!addToolsOpen}
          onToggleCollapsed={() => setAddToolsOpenPersisted(!addToolsOpen)}
        >
          {addToolsOpen && (
            <>
              <SearchField label="Search library tools" value={search} onChange={setSearch} />
              <button
                onClick={() => setSelected(new Set(availableTools.map(tool => tool.id)))}
                disabled={availableTools.length === 0}
                className="btn-secondary h-9 px-3 text-xs"
              >
                Select all
              </button>
            </>
          )}
        </SectionHeader>
        {addToolsOpen && (availableTools.length > 0 ? (
          <>
            <ul className={TILE_GRID}>
              {availableTools.map(tool => {
                const isSelected = selected.has(tool.id)
                const projectLabel = toolProjectLabel(tool.project_ids, projectNameById)
                return (
                  <li key={tool.id}>
                    <button
                      onClick={() => toggleSelected(tool.id)}
                      aria-pressed={isSelected}
                      className={`card flex w-full cursor-pointer items-center py-2 pr-3 text-left ${isSelected ? '!border-accent bg-accent-muted' : ''}`}
                    >
                      <span className="flex w-11 flex-shrink-0 justify-center"><CheckIcon selected={isSelected} /></span>
                      <ToolSummaryItem tool={tool} className="flex-1">
                        {projectLabel && (
                          <span className="mt-0.5 block truncate text-2xs text-text-muted" title={projectLabel}>
                            {projectLabel}
                          </span>
                        )}
                      </ToolSummaryItem>
                    </button>
                  </li>
                )
              })}
            </ul>
            {selected.size > 0 && (
              <SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
                <button onClick={handleAddSelected} disabled={saving} className="btn-primary h-10 px-4 text-sm">
                  <Plus className="h-4 w-4" />
                  Add to project
                </button>
              </SelectionBar>
            )}
          </>
        ) : (
          <Empty>{search.trim() ? 'No tools match this search.' : 'Every tool in your library is in this project.'}</Empty>
        ))}
      </section>

      <section>
        <SectionHeader
          title="Linked bins"
          count={projectBins.length}
          collapsed={collapsedSections.linkedBins}
          onToggleCollapsed={() => setSectionCollapsed('linkedBins', !collapsedSections.linkedBins)}
        >
          {!collapsedSections.linkedBins && (
            <button
              onClick={() => setAddBinsOpen(prev => !prev)}
              aria-expanded={addBinsOpen}
              className="btn-secondary h-9 px-3 text-xs"
            >
              <Plus className="h-4 w-4" />
              Add existing bin
            </button>
          )}
        </SectionHeader>
        {!collapsedSections.linkedBins && addBinsOpen && (
          <div className="mb-4 space-y-3 rounded-lg bg-elevated p-4">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label className="flex min-h-8 items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={importExistingBinTools}
                  onChange={e => setImportExistingBinTools(e.target.checked)}
                />
                Import bin tools
              </label>
              <label className="flex min-h-8 items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={allowReassignBins}
                  onChange={e => setAllowReassignBins(e.target.checked)}
                />
                Show assigned bins
              </label>
              <button
                onClick={handleAddExistingBins}
                disabled={saving || selectedExistingBinIds.size === 0}
                className="btn-primary h-9 px-4 text-xs sm:ml-auto"
              >
                Add{selectedExistingBinIds.size > 0 ? ` ${selectedExistingBinIds.size}` : ' selected'}
              </button>
            </div>
            {existingBinOptions.length > 0 ? (
              <div className={TILE_GRID}>
                {existingBinOptions.map(bin => {
                  const selectedExisting = selectedExistingBinIds.has(bin.id)
                  return (
                    <button
                      key={bin.id}
                      onClick={() => setSelectedExistingBinIds(prev => {
                        const next = new Set(prev)
                        if (next.has(bin.id)) next.delete(bin.id)
                        else next.add(bin.id)
                        return next
                      })}
                      aria-pressed={selectedExisting}
                      className="flex cursor-pointer items-center gap-3 rounded border border-border-subtle bg-surface px-3 py-2 text-left transition-colors hover:bg-hover"
                    >
                      <CheckIcon selected={selectedExisting} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{binLabel(bin)}</span>
                        <span className="block text-2xs text-text-secondary">{binSizeLabel(bin)}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-text-secondary">No available bins to add.</p>
            )}
          </div>
        )}
        {!collapsedSections.linkedBins && (projectBins.length > 0 ? (
          <ul className={`${TILE_GRID} items-start`}>
            {projectBins.map(bin => {
              const isExpanded = expandedBinIds.has(bin.id)
              const binTools = getUniqueBinTools(bin, toolById)
              const outsideTools = binTools.filter(tool => !projectToolIds.has(tool.id))
              const projectToolsInBin = binTools.filter(tool => projectToolIds.has(tool.id))
              return (
                <li key={bin.id} className="card">
                  <div className="flex items-center gap-3 p-2 pr-1">
                    <Link
                      href={projectScopedHref(project.id, `/bins/${bin.id}`)}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded"
                    >
                      <span className="h-14 w-14 flex-shrink-0">
                        <BinFoam gridX={bin.grid_x} gridY={bin.grid_y} tools={bin.preview_tools} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold" title={binLabel(bin)}>{binLabel(bin)}</span>
                        <span className="block text-2xs text-text-secondary">{binSizeLabel(bin)}</span>
                        {outsideTools.length > 0 && (
                          <span className="block text-2xs font-medium text-warning">{outsideTools.length} from outside this project</span>
                        )}
                      </span>
                    </Link>
                    <span className="flex flex-shrink-0">
                      <button
                        onClick={() => handleDetachBin(bin.id)}
                        disabled={saving}
                        className="btn-icon"
                        title="Detach bin"
                        aria-label={`Detach ${binLabel(bin)}`}
                      >
                        <Unlink className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => requestBinDelete(bin.id)}
                        data-delete-shortcut
                        disabled={saving}
                        className="btn-icon hover:!bg-danger-soft hover:!text-danger"
                        title="Delete bin"
                        aria-label={`Delete ${binLabel(bin)}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => toggleExpandedBin(bin.id)}
                        aria-expanded={isExpanded}
                        className="btn-icon"
                        title={isExpanded ? 'Hide tools' : 'Show tools'}
                        aria-label={`${isExpanded ? 'Hide' : 'Show'} the tools in ${binLabel(bin)}`}
                      >
                        <ChevronDown className={`h-4 w-4 transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>
                    </span>
                  </div>
                  {isExpanded && (
                    <div className="space-y-1 border-t border-border p-2">
                      {projectToolsInBin.map(tool => (
                        <ToolSummaryButton
                          key={tool.id}
                          tool={tool}
                          onClick={() => router.push(projectScopedHref(project.id, `/tools/${tool.id}`))}
                        />
                      ))}
                      {projectToolsInBin.length === 0 && (
                        <p className="px-1 text-2xs text-text-secondary">No project tools in this bin.</p>
                      )}
                      {outsideTools.length > 0 && (
                        <>
                          <p className="px-1 pt-2 text-2xs font-medium text-warning">Outside project</p>
                          {outsideTools.map(tool => (
                            <ToolSummaryButton
                              key={tool.id}
                              tool={tool}
                              onClick={() => router.push(projectScopedHref(project.id, `/tools/${tool.id}`))}
                            />
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        ) : (
          <Empty>No bins yet. Select project tools above to create one.</Empty>
        ))}
      </section>

      <section>
        <SectionHeader
          title="Drawer plans"
          count={project.sketches.length}
          collapsed={collapsedSections.sketches}
          onToggleCollapsed={() => setSectionCollapsed('sketches', !collapsedSections.sketches)}
        >
          {!collapsedSections.sketches && (
            <button onClick={handleCreateSketch} disabled={creatingSketch} className="btn-secondary h-9 px-3 text-xs">
              {creatingSketch ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              New plan
            </button>
          )}
        </SectionHeader>
        {!collapsedSections.sketches && (project.sketches.length > 0 ? (
          <ul className={TILE_GRID}>
            {project.sketches.map(sketch => {
              const placedBinIds = new Set(sketch.bin_layout.map(placement => placement.bin_id))
              const sized = sketch.target_grid_x !== null && sketch.target_grid_y !== null
              return (
                <li key={sketch.id} className="card flex items-center gap-3 p-3 pr-1">
                  <LayoutGrid className="h-5 w-5 flex-shrink-0 text-text-muted" />
                  <Link href={`/projects/${project.id}/sketch/${sketch.id}`} className="min-w-0 flex-1 rounded">
                    <span className="block truncate text-sm font-semibold">{sketch.name}</span>
                    <span className="block text-2xs text-text-secondary">
                      {sized ? `${sketch.target_grid_x} × ${sketch.target_grid_y} units` : 'No drawer size'}
                      {`, ${placedBinIds.size} of ${projectBins.length} bins placed`}
                    </span>
                  </Link>
                  <button
                    onClick={() => requestSketchDelete(sketch.id)}
                    data-delete-shortcut
                    disabled={saving}
                    className="btn-icon hover:!bg-danger-soft hover:!text-danger"
                    title="Delete drawer plan"
                    aria-label={`Delete ${sketch.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <Empty>No drawer plans yet. Create one to arrange this project&apos;s bins in a drawer.</Empty>
        ))}
      </section>

      <section>
        <SectionHeader
          title="Bin defaults"
          collapsed={collapsedSections.binDefaults}
          onToggleCollapsed={() => setSectionCollapsed('binDefaults', !collapsedSections.binDefaults)}
        >
          <span className="text-xs text-text-secondary">
            {projectDefaultsStatus || (project.default_bin_config ? 'Project-specific defaults' : 'Using your defaults')}
          </span>
        </SectionHeader>
        {!collapsedSections.binDefaults && (
          <div className="max-w-md">
            <p className="mb-2 text-xs text-text-secondary">Settings you change here win over your own defaults for new bins in this project.</p>
            <BinConfigurator
              config={projectDefaultConfig}
              onChange={config => {
                setDefaultsDraft(draft => ({ config, base: draft?.base ?? userDefaultConfig }))
                setProjectDefaultsStatus('Not saved yet')
              }}
              base={userDefaultConfig}
              baseLabel="Your default"
              forDefaults
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={handleSaveProjectDefaults}
                disabled={savingProjectDefaults}
                className="btn-primary h-10 px-4 text-sm"
              >
                {savingProjectDefaults && <Loader2 className="h-4 w-4 animate-spin" />}
                Save defaults
              </button>
              <button
                type="button"
                onClick={handleClearProjectDefaults}
                disabled={savingProjectDefaults}
                className="btn-secondary h-10 px-4 text-sm"
              >
                Use my defaults
              </button>
            </div>
          </div>
        )}
      </section>

      <ConfirmModal
        open={deleteBinId !== null}
        title="Delete bin?"
        message="This will permanently delete the bin and all associated files."
        confirmText="Delete"
        variant="danger"
        onConfirm={handleDeleteBin}
        onCancel={clearBinDelete}
      />

      <ConfirmModal
        open={deleteSketchId !== null}
        title="Delete drawer plan?"
        message="This removes the plan and its bin placements. The bins themselves stay in the project."
        confirmText="Delete"
        variant="danger"
        onConfirm={handleDeleteSketch}
        onCancel={clearSketchDelete}
      />
    </div>
  )
}
