import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Columns3,
  ListChecks,
  Pencil,
  Plus,
  Table2,
  Trash2,
  Users,
} from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  SearchField,
  Select,
  Table,
  Tabs,
  Textarea,
} from '../components/ui';
import { PERMISSIONS, ROLE_LABELS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { businessApi, eventsApi, tasksApi } from '../services/api';
import { formatLabel, getStatusBadgeVariant } from '../utils/formatters';

const TASK_COLUMNS = [
  { id: 'Pending', label: 'Pending' },
  { id: 'In Progress', label: 'In Progress' },
  { id: 'Completed', label: 'Completed' },
  { id: 'Blocked', label: 'Blocked' },
];

const EMPTY_TEMPLATE_STEP = {
  title: '',
  category: 'Preparation',
  description: '',
  offsetHoursBeforeEvent: '12',
  defaultPriority: 'medium',
  requiredSkill: '',
};

export default function StaffTasksPage() {
  const { user } = useAuth();
  const canManageTasks = PERMISSIONS.canCreateAssignTasks(user?.role);
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState('kanban');
  const [tasks, setTasks] = useState([]);
  const [staff, setStaff] = useState([]);
  const [events, setEvents] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [overdueOnly, setOverdueOnly] = useState(false);

  // Create / Edit Task Modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    category: 'Preparation',
    eventId: '',
    assignedTo: '',
    priority: 'medium',
    dueDate: '',
    status: 'Pending',
  });
  const [taskError, setTaskError] = useState('');
  const [taskSaving, setTaskSaving] = useState(false);

  // Staff Operational Profile Modal (skills & availability)
  const [profileTarget, setProfileTarget] = useState(null);
  const [profileForm, setProfileForm] = useState({
    shift: '',
    phone: '',
    skillsText: '',
    availabilityStatus: 'available',
    unavailableDatesText: '',
    notes: '',
  });
  const [profileSaving, setProfileSaving] = useState(false);

  // Prep Template Modal
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [templateForm, setTemplateForm] = useState({
    name: '',
    eventType: 'All Events',
    description: '',
    steps: [{ ...EMPTY_TEMPLATE_STEP }],
  });
  const [templateError, setTemplateError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const reqs = [
        tasksApi.list(),
        eventsApi.list(),
        canManageTasks ? businessApi.listStaff() : Promise.resolve({ data: [] }),
        canManageTasks ? tasksApi.listTemplates() : Promise.resolve({ data: [] }),
      ];
      const [tasksRes, eventsRes, staffRes, tplRes] = await Promise.all(reqs);
      setTasks(tasksRes.data || []);
      setEvents(eventsRes.data?.events || []);
      setStaff(staffRes.data || []);
      setTemplates(tplRes.data || []);
    } catch (err) {
      setLoadError(err.message || 'Failed to load staff and tasks.');
    } finally {
      setLoading(false);
    }
  }, [canManageTasks]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const nowMs = Date.now();
  const isTaskOverdue = (task) =>
    task.status !== 'Completed' && task.dueDate && new Date(task.dueDate).getTime() < nowMs;

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        (t.assignedToName || '').toLowerCase().includes(q) ||
        (t.category || '').toLowerCase().includes(q) ||
        (t.event?.title || t.eventId?.title || '').toLowerCase().includes(q);
      const matchesPriority = priorityFilter === 'all' || t.priority === priorityFilter;
      const matchesAssignee =
        assigneeFilter === 'all' || String(t.assignedTo || '') === assigneeFilter;
      const matchesOverdue = !overdueOnly || isTaskOverdue(t);
      return matchesSearch && matchesPriority && matchesAssignee && matchesOverdue;
    });
  }, [tasks, search, priorityFilter, assigneeFilter, overdueOnly]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        (s.workCategories || []).some((w) => w.toLowerCase().includes(q)) ||
        (s.shift || '').toLowerCase().includes(q)
    );
  }, [staff, search]);

  const openAddTask = () => {
    setEditingTask(null);
    setTaskForm({
      title: '',
      description: '',
      category: 'Preparation',
      eventId: events[0]?.id || '',
      assignedTo: staff[0]?.id || '',
      priority: 'medium',
      dueDate: '',
      status: 'Pending',
    });
    setTaskError('');
    setTaskModalOpen(true);
  };

  const openEditTask = (task) => {
    setEditingTask(task);
    setTaskForm({
      title: task.title,
      description: task.description || '',
      category: task.category || 'Preparation',
      eventId: task.event?.id || task.eventId || '',
      assignedTo: task.assignedTo || '',
      priority: task.priority || 'medium',
      dueDate: task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 16) : '',
      status: task.status || 'Pending',
    });
    setTaskError('');
    setTaskModalOpen(true);
  };

  const handleSaveTask = async (e) => {
    e.preventDefault();
    if (!taskForm.title.trim() || !taskForm.dueDate) {
      setTaskError('Task title and due date are required.');
      return;
    }
    setTaskError('');
    setTaskSaving(true);
    try {
      const payload = {
        title: taskForm.title.trim(),
        description: taskForm.description.trim(),
        category: taskForm.category.trim() || 'Preparation',
        eventId: taskForm.eventId || null,
        assignedTo: taskForm.assignedTo || null,
        priority: taskForm.priority,
        dueDate: new Date(taskForm.dueDate).toISOString(),
        status: taskForm.status,
      };
      if (editingTask) {
        await tasksApi.update(editingTask.id, payload);
        addToast({ title: 'Task updated', message: payload.title, variant: 'success' });
      } else {
        await tasksApi.create(payload);
        addToast({ title: 'Task created', message: payload.title, variant: 'success' });
      }
      setTaskModalOpen(false);
      await loadData();
    } catch (err) {
      setTaskError(err.message || 'Failed to save task.');
    } finally {
      setTaskSaving(false);
    }
  };

  const handleStatusUpdate = async (task, nextStatus) => {
    try {
      if (nextStatus === 'Completed') {
        await tasksApi.complete(task.id);
      } else {
        await tasksApi.updateStatus(task.id, nextStatus);
      }
      addToast({
        title: 'Task updated',
        message: `${task.title} → ${nextStatus}`,
        variant: nextStatus === 'Completed' ? 'success' : 'info',
      });
      await loadData();
    } catch (err) {
      addToast({ title: 'Update failed', message: err.message, variant: 'error' });
    }
  };

  const openStaffProfileModal = (member) => {
    setProfileTarget(member);
    setProfileForm({
      shift: member.shift || 'Day',
      phone: member.phone || '',
      skillsText: (member.workCategories || []).join(', '),
      availabilityStatus: member.availability?.status || 'available',
      unavailableDatesText: (member.availability?.unavailableDates || []).join(', '),
      notes: member.availability?.notes || '',
    });
  };

  const handleSaveStaffProfile = async (e) => {
    e.preventDefault();
    if (!profileTarget) return;
    setProfileSaving(true);
    try {
      await businessApi.updateStaffProfile(profileTarget.id, {
        shift: profileForm.shift.trim(),
        phone: profileForm.phone.trim(),
        workCategories: profileForm.skillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        availability: {
          status: profileForm.availabilityStatus,
          unavailableDates: profileForm.unavailableDatesText
            .split(',')
            .map((d) => d.trim())
            .filter(Boolean),
          notes: profileForm.notes.trim(),
        },
      });
      addToast({
        title: 'Staff profile updated',
        message: `${profileTarget.name} skills & availability saved.`,
        variant: 'success',
      });
      setProfileTarget(null);
      await loadData();
    } catch (err) {
      addToast({ title: 'Update failed', message: err.message, variant: 'error' });
    } finally {
      setProfileSaving(false);
    }
  };

  const openAddTemplate = () => {
    setEditingTemplate(null);
    setTemplateForm({
      name: '',
      eventType: 'All Events',
      description: '',
      steps: [{ ...EMPTY_TEMPLATE_STEP }],
    });
    setTemplateError('');
    setTemplateModalOpen(true);
  };

  const openEditTemplate = (tpl) => {
    setEditingTemplate(tpl);
    setTemplateForm({
      name: tpl.name,
      eventType: tpl.eventType || 'All Events',
      description: tpl.description || '',
      steps: tpl.steps.map((s) => ({
        title: s.title,
        category: s.category || 'Preparation',
        description: s.description || '',
        offsetHoursBeforeEvent: String(s.offsetHoursBeforeEvent ?? 12),
        defaultPriority: s.defaultPriority || 'medium',
        requiredSkill: s.requiredSkill || '',
      })),
    });
    setTemplateError('');
    setTemplateModalOpen(true);
  };

  const handleSaveTemplate = async (e) => {
    e.preventDefault();
    const validSteps = templateForm.steps
      .filter((s) => s.title.trim())
      .map((s) => ({
        title: s.title.trim(),
        category: s.category.trim() || 'Preparation',
        description: s.description.trim(),
        offsetHoursBeforeEvent: Number(s.offsetHoursBeforeEvent || 0),
        defaultPriority: s.defaultPriority,
        requiredSkill: s.requiredSkill.trim(),
      }));

    if (!templateForm.name.trim() || !validSteps.length) {
      setTemplateError('Template name and at least one step with a title are required.');
      return;
    }

    try {
      const payload = {
        name: templateForm.name.trim(),
        eventType: templateForm.eventType.trim() || 'All Events',
        description: templateForm.description.trim(),
        steps: validSteps,
      };
      if (editingTemplate) {
        await tasksApi.updateTemplate(editingTemplate.id, payload);
        addToast({ title: 'Template updated', message: payload.name, variant: 'success' });
      } else {
        await tasksApi.createTemplate(payload);
        addToast({ title: 'Template created', message: payload.name, variant: 'success' });
      }
      setTemplateModalOpen(false);
      await loadData();
    } catch (err) {
      setTemplateError(err.message || 'Failed to save template.');
    }
  };

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Staff & Tasks"
          subtitle="Manage kitchen team skills, availability, preparation tasks, and workflow templates."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Staff & Tasks' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load Staff & Tasks" message={loadError} onRetry={loadData} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Staff & Tasks"
        subtitle="Staff directory, skills & availability, event prep templates, and task execution."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Staff & Tasks' }]}
        actions={
          canManageTasks && (
            <>
              <Button variant="outline" leftIcon={<ListChecks size={16} />} onClick={openAddTemplate}>
                New Prep Template
              </Button>
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openAddTask}>
                Create Task
              </Button>
            </>
          )
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'kanban', label: 'Task Board', icon: Columns3, count: tasks.length },
          { id: 'table', label: 'Task Table', icon: Table2, count: tasks.length },
          ...(canManageTasks
            ? [
                { id: 'templates', label: 'Prep Templates', icon: ClipboardList, count: templates.length },
                { id: 'staff', label: 'Staff Directory', icon: Users, count: staff.length },
              ]
            : []),
        ]}
      />

      {activeTab !== 'templates' && (
        <Card>
          <CardBody>
            <div className="cf-toolbar">
              <div className="cf-toolbar__filters">
                <div style={{ minWidth: 240, flex: '1 1 240px' }}>
                  <SearchField
                    id="staff-tasks-search"
                    label="Search tasks or staff"
                    placeholder={
                      activeTab === 'staff'
                        ? 'Search staff name, role, skill, shift...'
                        : 'Search task title, assignee, event, category...'
                    }
                    value={search}
                    onChange={setSearch}
                  />
                </div>
                {activeTab !== 'staff' && (
                  <>
                    <Select
                      aria-label="Filter by priority"
                      style={{ width: 150 }}
                      value={priorityFilter}
                      onChange={(e) => setPriorityFilter(e.target.value)}
                    >
                      <option value="all">All Priorities</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </Select>
                    {canManageTasks && (
                      <Select
                        aria-label="Filter by assignee"
                        style={{ width: 180 }}
                        value={assigneeFilter}
                        onChange={(e) => setAssigneeFilter(e.target.value)}
                      >
                        <option value="all">All Assignees</option>
                        {staff.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </Select>
                    )}
                    <Button
                      variant={overdueOnly ? 'primary' : 'outline'}
                      onClick={() => setOverdueOnly((prev) => !prev)}
                    >
                      Overdue Only
                    </Button>
                  </>
                )}
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      {activeTab === 'kanban' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: 'var(--space-4)',
            alignItems: 'start',
          }}
        >
          {TASK_COLUMNS.map((col) => {
            const colTasks = filteredTasks.filter((t) => t.status === col.id);
            return (
              <Card key={col.id}>
                <CardHeader title={`${col.label} (${colTasks.length})`} />
                <CardBody>
                  {colTasks.length === 0 ? (
                    <EmptyState title="Empty" description="No tasks in this stage." />
                  ) : (
                    <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                      {colTasks.map((task) => (
                        <div
                          key={task.id}
                          style={{
                            padding: 'var(--space-3)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: 'var(--color-bg-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 'var(--space-2)',
                          }}
                        >
                          <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                            <Badge
                              variant={
                                task.priority === 'high'
                                  ? 'danger'
                                  : task.priority === 'medium'
                                  ? 'warning'
                                  : 'neutral'
                              }
                            >
                              {formatLabel(task.priority)}
                            </Badge>
                            {isTaskOverdue(task) && <Badge variant="danger">Overdue</Badge>}
                          </div>
                          <div style={{ fontWeight: 'var(--font-semibold)', fontSize: 'var(--text-sm)' }}>
                            {task.title}
                          </div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                            {task.assignedToName || 'Unassigned'} •{' '}
                            {task.dueDate ? new Date(task.dueDate).toLocaleString('en-IN') : '—'}
                          </div>
                          {(task.event?.title || task.eventId?.title) && (
                            <div style={{ fontSize: '11px', color: 'var(--color-primary-active)' }}>
                              Event: {task.event?.title || task.eventId?.title}
                            </div>
                          )}
                          <Select
                            aria-label={`Status for ${task.title}`}
                            value={task.status}
                            style={{ height: 32, fontSize: 'var(--text-xs)' }}
                            onChange={(e) => handleStatusUpdate(task, e.target.value)}
                          >
                            {TASK_COLUMNS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      {activeTab === 'table' && (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            {
              key: 'title',
              header: 'Task',
              render: (row) => (
                <div>
                  <div style={{ fontWeight: 'var(--font-semibold)' }}>{row.title}</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    {row.category} {(row.event?.title || row.eventId?.title) ? `• ${row.event?.title || row.eventId?.title}` : ''}
                  </div>
                </div>
              ),
            },
            {
              key: 'assignedToName',
              header: 'Assignee',
              render: (row) => row.assignedToName || 'Unassigned',
            },
            {
              key: 'priority',
              header: 'Priority',
              render: (row) => (
                <Badge
                  variant={
                    row.priority === 'high' ? 'danger' : row.priority === 'medium' ? 'warning' : 'neutral'
                  }
                >
                  {formatLabel(row.priority)}
                </Badge>
              ),
            },
            {
              key: 'dueDate',
              header: 'Due Date',
              render: (row) => (
                <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                  <span>{row.dueDate ? new Date(row.dueDate).toLocaleString('en-IN') : '—'}</span>
                  {isTaskOverdue(row) && <Badge variant="danger">Overdue</Badge>}
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (row) => (
                <Select
                  aria-label={`Status for ${row.title}`}
                  value={row.status}
                  style={{ width: 145, height: 32 }}
                  onChange={(e) => handleStatusUpdate(row, e.target.value)}
                >
                  {TASK_COLUMNS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              ),
            },
            {
              key: 'actions',
              header: 'Actions',
              render: (row) => (
                <div className="cf-row-wrap" style={{ gap: 'var(--space-1)' }}>
                  {row.status !== 'Completed' && (
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<CheckCircle2 size={14} />}
                      onClick={() => handleStatusUpdate(row, 'Completed')}
                    >
                      Complete
                    </Button>
                  )}
                  {canManageTasks && (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconOnly
                      aria-label={`Edit ${row.title}`}
                      onClick={() => openEditTask(row)}
                    >
                      <Pencil size={14} />
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
          data={filteredTasks}
          emptyTitle="No matching tasks"
        />
      )}

      {activeTab === 'templates' && canManageTasks && (
        <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {templates.length === 0 ? (
            <Card>
              <CardBody>
                <EmptyState
                  icon={ListChecks}
                  title="No preparation task templates configured"
                  description="Create reusable kitchen & logistics prep templates tailored to your business workflow (e.g. Vegetable cutting, Main course prep, Packing, Venue setup)."
                  action={
                    <Button variant="primary" onClick={openAddTemplate}>
                      Create Prep Template
                    </Button>
                  }
                />
              </CardBody>
            </Card>
          ) : (
            <div className="cf-grid-2">
              {templates.map((tpl) => (
                <Card key={tpl.id}>
                  <CardHeader
                    title={tpl.name}
                    description={`${tpl.eventType} • ${tpl.steps.length} step(s)`}
                    actions={
                      <div className="cf-row-wrap" style={{ gap: 'var(--space-1)' }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          iconOnly
                          aria-label={`Edit ${tpl.name}`}
                          onClick={() => openEditTemplate(tpl)}
                        >
                          <Pencil size={14} />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          iconOnly
                          aria-label={`Delete ${tpl.name}`}
                          onClick={async () => {
                            await tasksApi.deleteTemplate(tpl.id);
                            addToast({ title: 'Template deleted', variant: 'info' });
                            await loadData();
                          }}
                        >
                          <Trash2 size={14} color="var(--color-danger)" />
                        </Button>
                      </div>
                    }
                  />
                  <CardBody>
                    <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
                      {tpl.steps.map((step, i) => (
                        <div
                          key={i}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 'var(--text-xs)',
                            padding: '6px 10px',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: 'var(--color-bg-subtle)',
                          }}
                        >
                          <span>
                            <strong>{step.title}</strong> ({step.category})
                            {step.requiredSkill ? ` • Skill: ${step.requiredSkill}` : ''}
                          </span>
                          <span>-{step.offsetHoursBeforeEvent}h</span>
                        </div>
                      ))}
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'staff' && canManageTasks && (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            {
              key: 'name',
              header: 'Staff Member',
              render: (row) => (
                <div>
                  <div style={{ fontWeight: 'var(--font-semibold)' }}>{row.name}</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    {row.email}
                  </div>
                </div>
              ),
            },
            {
              key: 'role',
              header: 'Role',
              render: (row) => <Badge variant="neutral">{ROLE_LABELS[row.role] || row.role}</Badge>,
            },
            {
              key: 'workCategories',
              header: 'Work Categories / Skills',
              render: (row) =>
                row.workCategories?.length > 0 ? (
                  <div className="cf-row-wrap" style={{ gap: 4 }}>
                    {row.workCategories.map((skill) => (
                      <Badge key={skill} variant="info">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  '—'
                ),
            },
            { key: 'shift', header: 'Shift' },
            {
              key: 'availability',
              header: 'Availability',
              render: (row) => (
                <Badge variant={getStatusBadgeVariant(row.availability?.status || 'available')} dot>
                  {formatLabel(row.availability?.status || 'available')}
                </Badge>
              ),
            },
            {
              key: 'isActive',
              header: 'Active',
              render: (row) => (
                <Badge variant={row.isActive ? 'success' : 'danger'}>
                  {row.isActive ? 'Active' : 'Inactive'}
                </Badge>
              ),
            },
            {
              key: 'actions',
              header: 'Profile',
              render: (row) => (
                <Button size="sm" variant="outline" onClick={() => openStaffProfileModal(row)}>
                  Edit Skills / Availability
                </Button>
              ),
            },
          ]}
          data={filteredStaff}
          emptyTitle="No staff members found"
        />
      )}

      {/* Create / Edit Task Modal */}
      <Modal
        isOpen={taskModalOpen}
        onClose={() => setTaskModalOpen(false)}
        title={editingTask ? 'Edit Kitchen / Prep Task' : 'Create Preparation Task'}
        footer={
          <>
            <Button variant="outline" onClick={() => setTaskModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={taskSaving} onClick={handleSaveTask}>
              {editingTask ? 'Save Task' : 'Create Task'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveTask} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {taskError && (
            <div className="cf-field__error" role="alert">
              {taskError}
            </div>
          )}
          <FormField id="tsk-title" label="Task Title" required>
            <Input
              id="tsk-title"
              value={taskForm.title}
              onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
            />
          </FormField>
          <div className="cf-form-grid">
            <FormField id="tsk-cat" label="Work Category">
              <Input
                id="tsk-cat"
                value={taskForm.category}
                onChange={(e) => setTaskForm({ ...taskForm, category: e.target.value })}
                placeholder="Vegetable cutting, Packing..."
              />
            </FormField>
            <FormField id="tsk-event" label="Event Reference">
              <Select
                id="tsk-event"
                value={taskForm.eventId}
                onChange={(e) => setTaskForm({ ...taskForm, eventId: e.target.value })}
              >
                <option value="">-- General Task --</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title} ({ev.eventDate})
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="tsk-assignee" label="Assign Employee">
              <Select
                id="tsk-assignee"
                value={taskForm.assignedTo}
                onChange={(e) => setTaskForm({ ...taskForm, assignedTo: e.target.value })}
              >
                <option value="">-- Unassigned --</option>
                {staff
                  .filter((s) => s.isActive)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({ROLE_LABELS[s.role] || s.role} •{' '}
                      {formatLabel(s.availability?.status || 'available')})
                    </option>
                  ))}
              </Select>
            </FormField>
            <FormField id="tsk-priority" label="Priority">
              <Select
                id="tsk-priority"
                value={taskForm.priority}
                onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </Select>
            </FormField>
            <FormField id="tsk-due" label="Due Date" required>
              <Input
                id="tsk-due"
                type="datetime-local"
                value={taskForm.dueDate}
                onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
              />
            </FormField>
            <FormField id="tsk-status" label="Status">
              <Select
                id="tsk-status"
                value={taskForm.status}
                onChange={(e) => setTaskForm({ ...taskForm, status: e.target.value })}
              >
                {TASK_COLUMNS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <FormField id="tsk-desc" label="Description">
            <Textarea
              id="tsk-desc"
              value={taskForm.description}
              onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
            />
          </FormField>
        </form>
      </Modal>

      {/* Staff Skills & Availability Modal */}
      <Modal
        isOpen={Boolean(profileTarget)}
        onClose={() => setProfileTarget(null)}
        title={profileTarget ? `Staff Profile — ${profileTarget.name}` : 'Edit Staff Profile'}
        footer={
          <>
            <Button variant="outline" onClick={() => setProfileTarget(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={profileSaving} onClick={handleSaveStaffProfile}>
              Save Profile
            </Button>
          </>
        }
      >
        {profileTarget && (
          <form onSubmit={handleSaveStaffProfile} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
            <div className="cf-form-grid">
              <FormField id="sp-shift" label="Shift">
                <Input
                  id="sp-shift"
                  value={profileForm.shift}
                  onChange={(e) => setProfileForm({ ...profileForm, shift: e.target.value })}
                />
              </FormField>
              <FormField id="sp-avail" label="Availability Status">
                <Select
                  id="sp-avail"
                  value={profileForm.availabilityStatus}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, availabilityStatus: e.target.value })
                  }
                >
                  <option value="available">Available</option>
                  <option value="busy">Busy</option>
                  <option value="on_leave">On Leave</option>
                </Select>
              </FormField>
            </div>
            <FormField
              id="sp-skills"
              label="Work Categories / Skills (comma-separated)"
              hint="Used for matching tasks from preparation templates."
            >
              <Input
                id="sp-skills"
                value={profileForm.skillsText}
                onChange={(e) => setProfileForm({ ...profileForm, skillsText: e.target.value })}
                placeholder="Vegetable Cutting, Biryani, Packing, Venue Setup"
              />
            </FormField>
            <FormField
              id="sp-dates"
              label="Unavailable Dates (comma-separated YYYY-MM-DD)"
            >
              <Input
                id="sp-dates"
                value={profileForm.unavailableDatesText}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, unavailableDatesText: e.target.value })
                }
                placeholder="2026-12-06, 2026-12-10"
              />
            </FormField>
            <FormField id="sp-notes" label="Availability Notes">
              <Input
                id="sp-notes"
                value={profileForm.notes}
                onChange={(e) => setProfileForm({ ...profileForm, notes: e.target.value })}
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Prep Task Template Modal */}
      <Modal
        isOpen={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        title={editingTemplate ? `Edit Template — ${editingTemplate.name}` : 'Create Prep Task Template'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setTemplateModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSaveTemplate}>
              Save Template
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveTemplate} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {templateError && (
            <div className="cf-field__error" role="alert">
              {templateError}
            </div>
          )}
          <div className="cf-form-grid">
            <FormField id="tpl-name" label="Template Name" required>
              <Input
                id="tpl-name"
                value={templateForm.name}
                onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })}
                placeholder="e.g. Full Wedding Kitchen & Venue Setup"
              />
            </FormField>
            <FormField id="tpl-type" label="Event Type">
              <Input
                id="tpl-type"
                value={templateForm.eventType}
                onChange={(e) => setTemplateForm({ ...templateForm, eventType: e.target.value })}
              />
            </FormField>
          </div>

          <FormField id="tpl-steps" label="Preparation Steps" required>
            <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
              {templateForm.steps.map((step, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.6fr 1fr 0.7fr 1fr auto',
                    gap: 'var(--space-2)',
                    alignItems: 'center',
                  }}
                >
                  <Input
                    aria-label="Step title"
                    placeholder="Step title (e.g. Vegetable cutting)"
                    value={step.title}
                    onChange={(e) =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        steps: prev.steps.map((s, i) =>
                          i === idx ? { ...s, title: e.target.value } : s
                        ),
                      }))
                    }
                  />
                  <Input
                    aria-label="Category"
                    placeholder="Category"
                    value={step.category}
                    onChange={(e) =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        steps: prev.steps.map((s, i) =>
                          i === idx ? { ...s, category: e.target.value } : s
                        ),
                      }))
                    }
                  />
                  <Input
                    aria-label="Hours before event"
                    type="number"
                    min="0"
                    placeholder="-Hours"
                    value={step.offsetHoursBeforeEvent}
                    onChange={(e) =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        steps: prev.steps.map((s, i) =>
                          i === idx ? { ...s, offsetHoursBeforeEvent: e.target.value } : s
                        ),
                      }))
                    }
                  />
                  <Input
                    aria-label="Required skill"
                    placeholder="Skill match"
                    value={step.requiredSkill}
                    onChange={(e) =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        steps: prev.steps.map((s, i) =>
                          i === idx ? { ...s, requiredSkill: e.target.value } : s
                        ),
                      }))
                    }
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    iconOnly
                    onClick={() =>
                      setTemplateForm((prev) => ({
                        ...prev,
                        steps:
                          prev.steps.length > 1
                            ? prev.steps.filter((_, i) => i !== idx)
                            : prev.steps,
                      }))
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setTemplateForm((prev) => ({
                      ...prev,
                      steps: [...prev.steps, { ...EMPTY_TEMPLATE_STEP }],
                    }))
                  }
                >
                  + Add Prep Step
                </Button>
              </div>
            </div>
          </FormField>
        </form>
      </Modal>
    </div>
  );
}
