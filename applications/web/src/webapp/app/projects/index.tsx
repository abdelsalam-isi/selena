/**
 * Projects page (role 5 — Webapp Room, 2026-11-06).
 *
 * `#/projects` used to parse as a chat session id ("projects") and resume a
 * phantom session — white page, spinner, nothing ever loads. Projects had no
 * page of their own: only the sidebar section (`$projectTree`) and the
 * command palette's per-project rows. This is the real page: the same tree
 * the sidebar shows, as a list. Selecting a project enters its scope
 * (sidebar drill-in, same as the palette); "New session" starts a work
 * session at the project root.
 */
import { compactNumber } from '@hermes/shared'
import { useStore } from '@nanostores/react'

import { PageLoader } from '@webapp/components/page-loader'
import { Button } from '@webapp/components/ui/button'
import { useI18n } from '@webapp/i18n'
import { $dismissedAutoProjectIds, filterVisibleProjects } from '@webapp/store/layout'
import { $projectsRpcAvailable, $projectTree, $projectTreeLoading, goToProject, openFolderAsProject } from '@webapp/store/projects'

import { Panel, PanelAddButton, PanelEmpty, PanelHeader, PanelList, PanelListRow } from '../overlays/panel'

interface ProjectsViewProps {
  onClose: () => void
}

export function ProjectsView({ onClose }: ProjectsViewProps) {
  const { t } = useI18n()
  const projects = useStore($projectTree)
  const loading = useStore($projectTreeLoading)
  const rpcAvailable = useStore($projectsRpcAvailable)
  const dismissedAutoProjects = useStore($dismissedAutoProjectIds)

  const visible = filterVisibleProjects(projects, dismissedAutoProjects)
  const copy = t.sidebar.projects

  return (
    <Panel closeLabel={copy.sectionLabel} onClose={onClose}>
      <PanelHeader
        subtitle={`${visible.length} ${visible.length === 1 ? 'project' : 'projects'}`}
        title={copy.sectionLabel}
      />

      {loading && visible.length === 0 ? (
        <PageLoader label={t.common.loading} />
      ) : rpcAvailable === false ? (
        <PanelEmpty description={copy.staleBackend} icon="warning" title={copy.sectionLabel} />
      ) : visible.length === 0 ? (
        <PanelEmpty
          action={
            <Button onClick={() => void openFolderAsProject()} size="sm">
              {t.commandCenter.openFolder}
            </Button>
          }
          description="Open a folder to start a project, or start a session and it will appear here."
          icon="folder-library"
          title="No projects yet"
        />
      ) : (
        <PanelList>
          {visible.map(project => (
            <PanelListRow
              active={false}
              icon={project.icon || (project.isNoProject ? 'home' : 'folder-library')}
              key={project.id}
              menuItems={[
                {
                  icon: 'add',
                  label: 'New session',
                  onSelect: () => goToProject(project.id, { newSession: true })
                }
              ]}
              menuLabel={copy.menu}
              meta={
                [
                  `${project.sessionCount} ${project.sessionCount === 1 ? 'session' : 'sessions'}`,
                  project.totalTokens ? `${compactNumber(project.totalTokens)} tokens` : null
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
              onSelect={() => goToProject(project.id)}
              rowKey={`project-${project.id}`}
              title={project.label}
            />
          ))}
          <PanelAddButton label={t.commandCenter.openFolder} onClick={() => void openFolderAsProject()} />
        </PanelList>
      )}
    </Panel>
  )
}
