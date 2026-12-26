'use client'

import { Suspense, useState, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowUpDown, Box, ChevronDown, Plus } from 'lucide-react'
import { ImageUploader } from '@/components/ImageUploader'
import { ConfirmModal } from '@/components/ConfirmModal'
import { ModelToolDialog } from '@/components/ModelToolDialog'
import { NameModal } from '@/components/NameModal'
import { SelectionBar } from '@/components/SelectionBar'
import { SearchField } from '@/components/SearchField'
import { HowItWorksSteps } from '@/components/GuidedTour'
import { BinCard, CardSkeletons, ProjectCard, StationCard, ToolCard } from '@/components/HomeCards'
import { uploadImage, listTools, listBins, listProjects, listPhotoStations, deleteTool, deleteBin, deleteProject, deletePhotoStation, updatePhotoStation, createBin, createProject, getAvailableKeys } from '@/lib/api'
import { markNewBin } from '@/lib/newBin'
import type { ToolSummary, BinSummary, BinProjectSummary, PhotoStation, ProjectStatus } from '@/types'
import { Alert } from '@/components/Alert'
import { MODEL_FILES } from '@/lib/constants'
import { saveSettings } from '@/lib/settings'
import { flushSettings } from '@/lib/settingsSync'
import { useSettings } from '@/hooks/useSettings'
import { useDeleteConfirmation } from '@/hooks/useDeleteConfirmation'
import { projectNameMap, projectStatusLabels, toolProjectLabel, toolProjectTitle } from '@/lib/projectSelectors'
import { filterToolsByStatus, getToolQuickFilterCounts } from '@/lib/toolFilters'
import type { ToolQuickFilter } from '@/lib/toolFilters'

const PAGE = 'mx-auto max-w-7xl space-y-8 py-2 sm:py-4'
const SECTION_COLLAPSE_KEY = 'tracefinity.home.collapsedSections'

function loadProjectsCollapsed(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return JSON.parse(window.localStorage.getItem(SECTION_COLLAPSE_KEY) ?? '{}').projects === true
  } catch {
    return false
  }
}

function saveProjectsCollapsed(collapsed: boolean) {
  window.localStorage.setItem(SECTION_COLLAPSE_KEY, JSON.stringify({ projects: collapsed }))
}

function FilterChip({ option, active, onSelect }: {
  option: { label: string; count: number }
  active: boolean
  onSelect: () => void
}) {
  return (
    <button onClick={onSelect} aria-pressed={active} className="chip">
      {option.label}
      <span className="tabular-nums text-text-muted">{option.count}</span>
    </button>
  )
}

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border-subtle px-6 py-10 text-center text-sm text-text-secondary">
      {children}
    </p>
  )
}

function HomeContent() {
  const router = useRouter()
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toolsList, setToolsList] = useState<ToolSummary[]>([])
  const [binsList, setBinsList] = useState<BinSummary[]>([])
  const [projectsList, setProjectsList] = useState<BinProjectSummary[]>([])
  const [stationsList, setStationsList] = useState<PhotoStation[]>([])
  const [photoStationsEnabled, setPhotoStationsEnabled] = useState(false)
  const [loading, setLoading] = useState(true)
  const { deleteTarget: deleteModal, requestDelete, clearDelete } = useDeleteConfirmation<{ type: 'tool' | 'bin' | 'project' | 'station'; id: string }>()
  const [creatingBin, setCreatingBin] = useState<string | null>(null)
  const [nameModal, setNameModal] = useState<{ toolIds?: string[] } | null>(null)
  const [projectModalOpen, setProjectModalOpen] = useState(false)
  const [renamingStation, setRenamingStation] = useState<{ id: string; name: string } | null>(null)
  const [savingStationNameId, setSavingStationNameId] = useState<string | null>(null)
  const [projectSearch, setProjectSearch] = useState('')
  const [projectStatusFilter, setProjectStatusFilter] = useState<ProjectStatus | 'all'>('all')
  const [toolSearch, setToolSearch] = useState('')
  const { toolSort = 'date' } = useSettings()
  // null while the library opens tools instead of picking them
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [toolQuickFilter, setToolQuickFilter] = useState<ToolQuickFilter>('all')
  const [projectsCollapsed, setProjectsCollapsed] = useState(loadProjectsCollapsed)

  const [modelFile, setModelFile] = useState<File | null>(null)
  const modelInput = useRef<HTMLInputElement>(null)

  const hasData = toolsList.length > 0 || binsList.length > 0 || projectsList.length > 0 || stationsList.length > 0

  const projectNameById = useMemo(() => projectNameMap(projectsList), [projectsList])

  const projectStatusFilterOptions = useMemo(() => {
    const counts = new Map<ProjectStatus, number>()
    for (const project of projectsList) {
      counts.set(project.status, (counts.get(project.status) || 0) + 1)
    }
    const statuses: ProjectStatus[] = ['active', 'ready_to_print', 'printed', 'archived']
    return [
      { value: 'all' as const, label: 'All', count: projectsList.length },
      ...statuses.map(status => ({
        value: status,
        label: projectStatusLabels[status],
        count: counts.get(status) || 0,
      })),
    ]
  }, [projectsList])

  const filteredProjects = useMemo(() => {
    let list = projectsList
    if (projectStatusFilter !== 'all') {
      list = list.filter(project => project.status === projectStatusFilter)
    }
    if (projectSearch.trim()) {
      const q = projectSearch.toLowerCase()
      list = list.filter(project => project.name.toLowerCase().includes(q))
    }
    return list
  }, [projectsList, projectSearch, projectStatusFilter])

  const projectBinToolIds = useMemo(() => {
    const placed = new Set<string>()
    for (const bin of binsList) {
      if (!bin.project_id) continue
      for (const toolId of bin.tool_ids || []) placed.add(toolId)
    }
    return placed
  }, [binsList])

  const filteredTools = useMemo(() => {
    let list = filterToolsByStatus(toolsList, toolQuickFilter, projectBinToolIds)
    if (toolSearch.trim()) {
      const q = toolSearch.toLowerCase()
      list = list.filter(t => t.name.toLowerCase().includes(q))
    }
    if (toolSort === 'name') {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    }
    return list
  }, [toolsList, projectBinToolIds, toolQuickFilter, toolSearch, toolSort])

  const toolQuickFilterOptions = useMemo(() => {
    const counts = getToolQuickFilterCounts(toolsList, projectBinToolIds)
    return [
      { value: 'all' as const, label: 'All', count: counts.all },
      { value: 'placed' as const, label: 'Placed', count: counts.placed },
      { value: 'unassigned' as const, label: 'Unassigned', count: counts.unassigned },
    ]
  }, [toolsList, projectBinToolIds])

  const viewOptions = [
    { value: 'tools' as const, label: 'Tools', count: toolsList.length },
    { value: 'bins' as const, label: 'Bins', count: binsList.length },
    ...(photoStationsEnabled && stationsList.length > 0
      ? [{ value: 'stations' as const, label: 'Stations', count: stationsList.length }]
      : []),
  ]
  const requestedView = useSearchParams().get('view')
  const view = viewOptions.find(option => option.value === requestedView)?.value ?? 'tools'

  function toggleProjects() {
    setProjectsCollapsed(prev => {
      saveProjectsCollapsed(!prev)
      return !prev
    })
  }

  useEffect(() => {
    async function loadData() {
      const [toolsResult, binsResult, projectsResult, keysResult] = await Promise.allSettled([
        listTools(),
        listBins(),
        listProjects(),
        getAvailableKeys(),
      ])

      if (toolsResult.status === 'fulfilled') setToolsList(toolsResult.value)
      if (binsResult.status === 'fulfilled') setBinsList(binsResult.value)
      if (projectsResult.status === 'fulfilled') setProjectsList(projectsResult.value)

      const stationsEnabled = keysResult.status === 'fulfilled' && keysResult.value.photo_stations
      setPhotoStationsEnabled(stationsEnabled)

      if (stationsEnabled) {
        try {
          setStationsList(await listPhotoStations())
        } catch {
          setStationsList([])
        }
      } else {
        setStationsList([])
      }

      setLoading(false)
    }
    loadData()
  }, [])

  async function handleUpload(file: File) {
    setUploading(true)
    setError(null)
    try {
      const result = await uploadImage(file)
      const tracePath = `/trace/${result.session_id}`
      router.push(photoStationsEnabled ? `${tracePath}?capture=1` : tracePath)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function handleDeleteTool(id: string) {
    try {
      await deleteTool(id)
      setToolsList(prev => prev.filter(t => t.id !== id))
    } catch { /* ignore */ }
    clearDelete()
  }

  async function handleDeleteBin(id: string) {
    try {
      await deleteBin(id)
      setBinsList(prev => prev.filter(b => b.id !== id))
    } catch { /* ignore */ }
    clearDelete()
  }

  async function handleDeleteProject(id: string) {
    try {
      await deleteProject(id)
      setProjectsList(prev => prev.filter(p => p.id !== id))
      setToolsList(prev => prev.map(t => ({
        ...t,
        project_ids: t.project_ids.filter(pid => pid !== id),
      })))
      setBinsList(prev => prev.map(b => b.project_id === id ? { ...b, project_id: null } : b))
    } catch { /* ignore */ }
    clearDelete()
  }

  async function handleDeleteStation(id: string) {
    try {
      await deletePhotoStation(id)
      setStationsList(prev => prev.filter(s => s.id !== id))
      setRenamingStation(prev => prev?.id === id ? null : prev)
    } catch { /* ignore */ }
    clearDelete()
  }

  async function handleSaveStationName() {
    if (!renamingStation) return
    if (savingStationNameId === renamingStation.id) return
    const name = renamingStation.name.trim()
    if (!name) return

    const stationId = renamingStation.id
    setSavingStationNameId(stationId)
    try {
      const updated = await updatePhotoStation(stationId, { name })
      setStationsList(prev => prev.map(station => station.id === updated.id ? updated : station))
      setRenamingStation(prev => prev?.id === stationId ? null : prev)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to rename station')
    } finally {
      setSavingStationNameId(prev => prev === stationId ? null : prev)
    }
  }

  function togglePicked(id: string) {
    setPicked(prev => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  async function handleCreateBin(name: string, toolIds?: string[]) {
    const sourceToolId = toolIds?.[0]
    if (sourceToolId) setCreatingBin(sourceToolId)
    setNameModal(null)
    try {
      // the server starts the bin from the saved defaults, so it needs the latest
      await flushSettings()
      const bin = await createBin({ name, tool_ids: toolIds })
      markNewBin(bin.id)
      router.push(`/bins/${bin.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to create bin')
    } finally {
      setCreatingBin(null)
    }
  }

  async function handleCreateProject(name: string) {
    setProjectModalOpen(false)
    try {
      const project = await createProject({ name })
      router.push(`/projects/${project.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to create project')
    }
  }

  if (loading) {
    return (
      <div className={PAGE}>
        <CardSkeletons />
      </div>
    )
  }

  const statusOptions = projectStatusFilterOptions.filter(option => option.count > 0 || option.value === projectStatusFilter)

  return (
    <div className={PAGE}>
      <ImageUploader
        onUpload={handleUpload}
        onCaptureRequest={photoStationsEnabled ? () => router.push('/trace') : undefined}
        disabled={uploading}
        uploading={uploading}
        compact={hasData}
      />
      <div className="!mt-2">
        <input
          ref={modelInput}
          type="file"
          accept={MODEL_FILES}
          aria-label="3D model of a tool"
          className="hidden"
          onChange={e => {
            setModelFile(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
        />
        <button onClick={() => modelInput.current?.click()} className="touch-target flex cursor-pointer items-center gap-1.5 rounded text-sm font-medium text-accent hover:underline">
          <Box className="h-4 w-4" />
          Make a tool from a 3D model instead
        </button>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      {!hasData && (
        <section aria-labelledby="how-it-works">
          <h2 id="how-it-works" className="mb-3 text-lg font-semibold">How it works</h2>
          <HowItWorksSteps />
        </section>
      )}

      {(projectsList.length > 0 || toolsList.length > 0) && (
        <section aria-labelledby="projects-heading">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button
              onClick={toggleProjects}
              className="touch-target -ml-1 mr-auto flex cursor-pointer items-center gap-1 rounded pr-2"
              aria-expanded={!projectsCollapsed}
            >
              <ChevronDown className={`h-5 w-5 text-text-muted transition-transform duration-150 ${projectsCollapsed ? '-rotate-90' : ''}`} />
              <h2 id="projects-heading" className="text-lg font-semibold">Projects</h2>
            </button>
            {!projectsCollapsed && projectsList.length > 4 && (
              <SearchField label="Search projects" value={projectSearch} onChange={setProjectSearch} />
            )}
            <button onClick={() => setProjectModalOpen(true)} className="btn-secondary h-9 px-3 text-xs">
              <Plus className="h-4 w-4" />
              New project
            </button>
          </div>
          {!projectsCollapsed && (
            <>
              {statusOptions.length > 2 && (
                <div role="group" aria-label="Filter projects by status" className="mb-3 flex gap-1.5 overflow-x-auto no-scrollbar">
                  {statusOptions.map(option => (
                    <FilterChip key={option.value} option={option} active={projectStatusFilter === option.value} onSelect={() => setProjectStatusFilter(option.value)} />
                  ))}
                </div>
              )}
              {projectsList.length === 0 ? (
                <EmptyNote>A project groups the tools and bins for one drawer. Create one to plan the drawer as a whole.</EmptyNote>
              ) : filteredProjects.length === 0 ? (
                <EmptyNote>No projects match this filter.</EmptyNote>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {filteredProjects.map(project => (
                    <ProjectCard key={project.id} project={project} onDelete={() => requestDelete({ type: 'project', id: project.id })} />
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {hasData && (
        <section aria-label="Library">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-border-subtle">
            <nav aria-label="Library" className="flex gap-5">
              {viewOptions.map(option => (
                <Link
                  key={option.value}
                  href={option.value === 'tools' ? '/' : `/?view=${option.value}`}
                  replace
                  scroll={false}
                  aria-current={view === option.value ? 'page' : undefined}
                  className={`-mb-px flex min-h-11 items-center gap-1.5 border-b-[3px] text-lg font-semibold transition-colors ${
                    view === option.value ? 'border-accent' : 'border-transparent text-text-muted hover:text-text-primary'
                  }`}
                >
                  {option.label}
                  <span className="text-sm font-normal tabular-nums text-text-muted">{option.count}</span>
                </Link>
              ))}
            </nav>
            <div className="flex w-full items-center gap-2 pb-2.5 sm:w-auto">
              {view === 'tools' && toolsList.length > 0 && (
                <>
                  <SearchField label="Search tools" value={toolSearch} onChange={setToolSearch} />
                  <button onClick={() => saveSettings({ toolSort: toolSort === 'name' ? 'date' : 'name' })} className="btn-secondary h-9 flex-shrink-0 px-3 text-xs" title="Change the sort order">
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    {toolSort === 'name' ? 'A-Z' : 'Recent'}
                  </button>
                  <button onClick={() => setPicked(picked ? null : new Set())} aria-pressed={picked !== null} className="btn-secondary h-9 flex-shrink-0 px-3 text-xs">
                    {picked ? 'Done' : 'Select'}
                  </button>
                </>
              )}
              {view === 'bins' && (
                <button onClick={() => setNameModal({})} className="btn-secondary h-9 px-3 text-xs">
                  <Plus className="h-4 w-4" />
                  New bin
                </button>
              )}
            </div>
          </div>

          {view === 'tools' && (toolsList.length === 0 ? (
            <EmptyNote>No tools yet. Upload a photo to trace the first ones.</EmptyNote>
          ) : (
            <>
              <div role="group" aria-label="Filter tools by status" className="mb-3 flex gap-1.5 overflow-x-auto no-scrollbar">
                {toolQuickFilterOptions.map(option => (
                  <FilterChip key={option.value} option={option} active={toolQuickFilter === option.value} onSelect={() => setToolQuickFilter(option.value)} />
                ))}
              </div>
              {filteredTools.length === 0 ? (
                <EmptyNote>No tools match this filter.</EmptyNote>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
                  {filteredTools.map(tool => (
                    <ToolCard
                      key={tool.id}
                      tool={tool}
                      projectId={tool.project_ids[0]}
                      projectLabel={toolProjectLabel(tool.project_ids, projectNameById)}
                      projectTitle={toolProjectTitle(tool.project_ids, projectNameById)}
                      inBin={projectBinToolIds.has(tool.id)}
                      creatingBin={creatingBin === tool.id}
                      picked={picked ? picked.has(tool.id) : null}
                      onPick={() => togglePicked(tool.id)}
                      onCreateBin={() => setNameModal({ toolIds: [tool.id] })}
                      onDelete={() => requestDelete({ type: 'tool', id: tool.id })}
                    />
                  ))}
                </ul>
              )}
              {picked && picked.size > 0 && (
                <SelectionBar count={picked.size} onClear={() => setPicked(new Set())}>
                  <button onClick={() => setNameModal({ toolIds: [...picked] })} className="btn-primary h-10 px-4 text-sm">Create bin</button>
                </SelectionBar>
              )}
            </>
          ))}

          {view === 'bins' && (binsList.length === 0 ? (
            <EmptyNote>No bins yet. Create one here, or start from a tool.</EmptyNote>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {binsList.map(bin => (
                <BinCard
                  key={bin.id}
                  bin={bin}
                  projectName={bin.project_id ? projectNameById.get(bin.project_id) : undefined}
                  onDelete={() => requestDelete({ type: 'bin', id: bin.id })}
                />
              ))}
            </ul>
          ))}

          {view === 'stations' && (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {stationsList.map(station => (
                <StationCard
                  key={station.id}
                  station={station}
                  renameValue={renamingStation?.id === station.id ? renamingStation.name : null}
                  savingName={savingStationNameId === station.id}
                  onRenameStart={() => setRenamingStation({ id: station.id, name: station.name })}
                  onRenameChange={(name) => setRenamingStation({ id: station.id, name })}
                  onRenameSave={handleSaveStationName}
                  onRenameCancel={() => setRenamingStation(null)}
                  onDelete={() => requestDelete({ type: 'station', id: station.id })}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      <ConfirmModal
        open={deleteModal !== null}
        title={
          deleteModal?.type === 'tool'
            ? 'Delete tool?'
            : deleteModal?.type === 'project'
              ? 'Delete project?'
              : deleteModal?.type === 'station'
                ? 'Delete station?'
                : 'Delete bin?'
        }
        message={
          deleteModal?.type === 'tool'
            ? 'This will permanently delete the tool from your library.'
            : deleteModal?.type === 'project'
              ? 'This will remove the project. Tools and bins will stay in your library.'
              : deleteModal?.type === 'station'
                ? 'This will remove the saved camera and paper alignment station.'
                : 'This will permanently delete the bin and all associated files.'
        }
        confirmText="Delete"
        variant="danger"
        onConfirm={() => {
          if (!deleteModal) return
          if (deleteModal.type === 'tool') handleDeleteTool(deleteModal.id)
          else if (deleteModal.type === 'project') handleDeleteProject(deleteModal.id)
          else if (deleteModal.type === 'station') handleDeleteStation(deleteModal.id)
          else handleDeleteBin(deleteModal.id)
        }}
        onCancel={() => clearDelete()}
      />

      {modelFile && (
        <ModelToolDialog
          file={modelFile}
          onLibraryChange={() => { listTools().then(setToolsList, () => {}) }}
          onOpen={id => router.push(`/tools/${id}`)}
          onClose={() => setModelFile(null)}
        />
      )}
      <NameModal
        open={nameModal !== null}
        onConfirm={(name) => handleCreateBin(name, nameModal?.toolIds)}
        onCancel={() => setNameModal(null)}
      />
      <NameModal
        open={projectModalOpen}
        title="New project"
        description="Name this drawer or multi-bin plan."
        placeholder="e.g. Top drawer sockets"
        onConfirm={handleCreateProject}
        onCancel={() => setProjectModalOpen(false)}
      />
    </div>
  )
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className={PAGE}><CardSkeletons /></div>}>
      <HomeContent />
    </Suspense>
  )
}
