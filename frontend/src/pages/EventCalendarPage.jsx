import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListChecks,
  Plus,
  Users,
} from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  Select,
  Table,
  Tabs,
  Textarea,
} from '../components/ui';
import { PERMISSIONS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { businessApi, eventsApi, tasksApi } from '../services/api';
import { formatDate, formatLabel, getStatusBadgeVariant } from '../utils/formatters';

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function EventCalendarPage() {
  const { user } = useAuth();
  const canManageEvents = PERMISSIONS.canCreateAssignTasks(user?.role);
  const { addToast } = useToast();

  const [viewMode, setViewMode] = useState('monthly');
  const [cursorDate, setCursorDate] = useState(new Date());
  const [events, setEvents] = useState([]);
  const [overlappingDates, setOverlappingDates] = useState([]);
  const [staffWarnings, setStaffWarnings] = useState([]);
  const [staff, setStaff] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Event Details Drawer
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [eventDetails, setEventDetails] = useState(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [generatingTasks, setGeneratingTasks] = useState(false);

  // Create Event Modal
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [eventForm, setEventForm] = useState({
    title: '',
    eventType: 'Wedding Reception',
    eventDate: toIsoDate(new Date()),
    startTime: '12:00',
    venue: '',
    guestCount: '200',
    mealType: 'Lunch',
    prepDeadline: '',
    assignedLeadId: '',
    assignedStaffIds: [],
    notes: '',
  });
  const [eventError, setEventError] = useState('');
  const [savingEvent, setSavingEvent] = useState(false);

  const loadCalendar = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const reqs = [
        eventsApi.list(),
        canManageEvents ? businessApi.listStaff() : Promise.resolve({ data: [] }),
        canManageEvents ? tasksApi.listTemplates() : Promise.resolve({ data: [] }),
      ];
      const [evRes, staffRes, tplRes] = await Promise.all(reqs);
      setEvents(evRes.data?.events || []);
      setOverlappingDates(evRes.data?.overlappingDates || []);
      setStaffWarnings(evRes.data?.staffWarnings || []);
      setStaff(staffRes.data || []);
      const tpls = tplRes.data || [];
      setTemplates(tpls);
      if (tpls.length > 0 && !selectedTemplateId) {
        setSelectedTemplateId(tpls[0].id);
      }
    } catch (err) {
      setLoadError(err.message || 'Failed to load event calendar.');
    } finally {
      setLoading(false);
    }
  }, [canManageEvents, selectedTemplateId]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  const loadSelectedEventDetails = useCallback(async (id) => {
    if (!id) {
      setEventDetails(null);
      return;
    }
    try {
      const res = await eventsApi.getOne(id);
      setEventDetails(res.data);
    } catch (err) {
      addToast({ title: 'Failed to load event details', message: err.message, variant: 'error' });
    }
  }, [addToast]);

  useEffect(() => {
    loadSelectedEventDetails(selectedEventId);
  }, [selectedEventId, loadSelectedEventDetails]);

  const eventsByDate = useMemo(() => {
    return events
      .filter((e) => e.status !== 'cancelled')
      .reduce((acc, evt) => {
        acc[evt.eventDate] = acc[evt.eventDate] || [];
        acc[evt.eventDate].push(evt);
        return acc;
      }, {});
  }, [events]);

  const monthDays = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < startWeekday; i += 1) cells.push(null);
    for (let day = 1; day <= totalDays; day += 1) {
      const d = new Date(year, month, day);
      cells.push({ dateObj: d, iso: toIsoDate(d), dayNumber: day });
    }
    return cells;
  }, [cursorDate]);

  const weekDays = useMemo(() => {
    const start = new Date(cursorDate);
    start.setDate(cursorDate.getDate() - cursorDate.getDay());
    return Array.from({ length: 7 }).map((_, idx) => {
      const d = new Date(start);
      d.setDate(start.getDate() + idx);
      return { dateObj: d, iso: toIsoDate(d) };
    });
  }, [cursorDate]);

  const shiftPeriod = (direction) => {
    const next = new Date(cursorDate);
    if (viewMode === 'monthly') next.setMonth(next.getMonth() + direction);
    else next.setDate(next.getDate() + direction * 7);
    setCursorDate(next);
  };

  const handleCreateEvent = async (e) => {
    e.preventDefault();
    if (!eventForm.title.trim() || !eventForm.venue.trim() || !eventForm.eventDate || Number(eventForm.guestCount) <= 0) {
      setEventError('Title, date, venue, and positive guest count are required.');
      return;
    }
    setEventError('');
    setSavingEvent(true);
    try {
      const res = await eventsApi.create({
        title: eventForm.title.trim(),
        eventType: eventForm.eventType.trim(),
        eventDate: eventForm.eventDate,
        startTime: eventForm.startTime,
        venue: eventForm.venue.trim(),
        guestCount: Number(eventForm.guestCount),
        mealType: eventForm.mealType,
        prepDeadline: eventForm.prepDeadline ? new Date(eventForm.prepDeadline).toISOString() : null,
        assignedLeadId: eventForm.assignedLeadId || null,
        assignedStaffIds: eventForm.assignedStaffIds,
        notes: eventForm.notes.trim(),
      });
      addToast({ title: 'Event created', message: res.data.title, variant: 'success' });
      setEventModalOpen(false);
      await loadCalendar();
    } catch (err) {
      setEventError(err.message || 'Failed to create event.');
    } finally {
      setSavingEvent(false);
    }
  };

  const handleGenerateTasks = async () => {
    if (!selectedEventId || !selectedTemplateId) return;
    setGeneratingTasks(true);
    try {
      const res = await eventsApi.generateTasks(selectedEventId, {
        templateId: selectedTemplateId,
        autoAssign: true,
      });
      addToast({
        title: 'Preparation tasks created',
        message: `Generated ${res.data.length} task(s) from template.`,
        variant: 'success',
      });
      await Promise.all([loadSelectedEventDetails(selectedEventId), loadCalendar()]);
    } catch (err) {
      addToast({ title: 'Generation failed', message: err.message, variant: 'error' });
    } finally {
      setGeneratingTasks(false);
    }
  };

  const periodTitle =
    viewMode === 'monthly'
      ? cursorDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
      : `Week of ${formatDate(weekDays[0].iso)} – ${formatDate(weekDays[6].iso)}`;

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Event Calendar"
          subtitle="Monthly and weekly catering calendar with overlap and staff availability checks."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Event Calendar' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load Event Calendar" message={loadError} onRetry={loadCalendar} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Event Calendar"
        subtitle="Schedule events, inspect prep deadlines, detect overlaps, and verify staff availability."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Event Calendar' }]}
        actions={
          <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
            <Button variant="outline" size="sm" onClick={() => shiftPeriod(-1)} aria-label="Previous period">
              <ChevronLeft size={16} />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCursorDate(new Date())}>
              Today
            </Button>
            <Button variant="outline" size="sm" onClick={() => shiftPeriod(1)} aria-label="Next period">
              <ChevronRight size={16} />
            </Button>
            {canManageEvents && (
              <Button variant="primary" size="sm" leftIcon={<Plus size={15} />} onClick={() => setEventModalOpen(true)}>
                New Event
              </Button>
            )}
          </div>
        }
      />

      {/* Overlapping Event & Staff Availability Warnings */}
      {(overlappingDates.length > 0 || staffWarnings.length > 0) && (
        <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
          {overlappingDates.length > 0 && (
            <Card>
              <CardBody>
                <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                    <AlertTriangle size={20} color="var(--color-warning)" />
                    <div>
                      <div style={{ fontWeight: 'var(--font-semibold)', fontSize: 'var(--text-sm)' }}>
                        Overlapping Events Detected
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                        Concurrent events scheduled on: {overlappingDates.map(formatDate).join(', ')}
                      </div>
                    </div>
                  </div>
                  <Badge variant="warning" dot>
                    {overlappingDates.length} Overlap Date(s)
                  </Badge>
                </div>
              </CardBody>
            </Card>
          )}

          {staffWarnings.length > 0 && (
            <Card>
              <CardBody>
                <div className="cf-row-wrap" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-3)' }}>
                    <Users size={20} color="var(--color-danger)" style={{ marginTop: 2 }} />
                    <div>
                      <div style={{ fontWeight: 'var(--font-semibold)', fontSize: 'var(--text-sm)' }}>
                        Staff Availability Warnings ({staffWarnings.length})
                      </div>
                      {staffWarnings.slice(0, 3).map((w, i) => (
                        <div key={i} style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                          • {w.message}
                        </div>
                      ))}
                    </div>
                  </div>
                  <Badge variant="danger" dot>
                    Staffing Alert
                  </Badge>
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      )}

      <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
        <Tabs
          activeTab={viewMode}
          onChange={setViewMode}
          tabs={[
            { id: 'monthly', label: 'Monthly View', icon: CalendarIcon },
            { id: 'weekly', label: 'Weekly View', icon: Clock },
          ]}
        />
        <div style={{ fontWeight: 'var(--font-semibold)', fontSize: 'var(--text-md)' }}>
          {periodTitle}
        </div>
      </div>

      {loading ? (
        <Card>
          <CardBody>Loading calendar events...</CardBody>
        </Card>
      ) : viewMode === 'monthly' ? (
        <Card>
          <CardBody>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                gap: 'var(--space-2)',
              }}
            >
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                <div
                  key={day}
                  style={{
                    fontSize: 'var(--text-xs)',
                    fontWeight: 'var(--font-semibold)',
                    color: 'var(--color-text-muted)',
                    padding: 'var(--space-1) var(--space-2)',
                  }}
                >
                  {day}
                </div>
              ))}

              {monthDays.map((cell, idx) => {
                if (!cell) {
                  return (
                    <div
                      key={`empty-${idx}`}
                      style={{
                        minHeight: 96,
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--color-bg-subtle)',
                        opacity: 0.45,
                      }}
                    />
                  );
                }

                const dayEvents = eventsByDate[cell.iso] || [];
                const hasOverlap = overlappingDates.includes(cell.iso);
                return (
                  <div
                    key={cell.iso}
                    style={{
                      minHeight: 96,
                      padding: 'var(--space-2)',
                      borderRadius: 'var(--radius-md)',
                      border: `1px solid ${hasOverlap ? 'var(--color-warning)' : 'var(--color-border)'}`,
                      backgroundColor: hasOverlap ? 'var(--color-warning-bg)' : 'var(--color-bg-surface)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 'var(--text-xs)',
                        fontWeight: 'var(--font-semibold)',
                      }}
                    >
                      <span>{cell.dayNumber}</span>
                      {hasOverlap && <Badge variant="warning">Overlap</Badge>}
                    </div>

                    {dayEvents.map((evt) => (
                      <button
                        key={evt.id}
                        type="button"
                        onClick={() => setSelectedEventId(evt.id)}
                        style={{
                          textAlign: 'left',
                          border: '1px solid var(--color-primary-border)',
                          backgroundColor: 'var(--color-primary-soft)',
                          color: 'var(--color-primary-active)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '3px 6px',
                          fontSize: '11px',
                          fontWeight: 'var(--font-medium)',
                          cursor: 'pointer',
                        }}
                      >
                        {evt.startTime} {evt.title} ({evt.guestCount})
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          </CardBody>
        </Card>
      ) : (
        <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {weekDays.map((day) => {
            const dayEvents = eventsByDate[day.iso] || [];
            return (
              <Card key={day.iso}>
                <CardHeader
                  title={day.dateObj.toLocaleDateString('en-IN', {
                    weekday: 'long',
                    day: '2-digit',
                    month: 'short',
                  })}
                  actions={
                    dayEvents.length > 1 ? (
                      <Badge variant="warning" dot>
                        {dayEvents.length} Events Overlap
                      </Badge>
                    ) : null
                  }
                />
                <CardBody>
                  {dayEvents.length === 0 ? (
                    <EmptyState title="No events scheduled" description="Kitchen capacity available." />
                  ) : (
                    <div className="cf-grid-2">
                      {dayEvents.map((evt) => (
                        <div
                          key={evt.id}
                          style={{
                            padding: 'var(--space-4)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 'var(--radius-md)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 'var(--space-2)',
                          }}
                        >
                          <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                            <strong>{evt.title}</strong>
                            <Badge variant={getStatusBadgeVariant(evt.status)}>
                              {formatLabel(evt.status)}
                            </Badge>
                          </div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                            {evt.startTime} • {evt.venue} • {evt.guestCount} guests
                          </div>
                          <div style={{ fontSize: 'var(--text-xs)' }}>
                            Prep Tasks: {evt.taskStats?.completed || 0}/{evt.taskStats?.total || 0} completed
                          </div>
                          <div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setSelectedEventId(evt.id)}
                            >
                              View Event & Tasks
                            </Button>
                          </div>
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

      {/* Event Details & Prep Template Generation Drawer */}
      <DetailDrawer
        isOpen={Boolean(selectedEventId)}
        onClose={() => setSelectedEventId(null)}
        title={eventDetails?.event?.title || 'Event Details'}
        subtitle={
          eventDetails?.event
            ? `${formatDate(eventDetails.event.eventDate)} at ${eventDetails.event.startTime}`
            : ''
        }
      >
        {eventDetails?.event && (
          <div className="cf-stack" style={{ gap: 'var(--space-5)' }}>
            {eventDetails.warnings?.length > 0 && (
              <div
                style={{
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-danger-bg)',
                  border: '1px solid var(--color-danger-border)',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-danger)',
                }}
              >
                <strong>Staffing / Schedule Warnings:</strong>
                {eventDetails.warnings.map((w, i) => (
                  <div key={i}>• {w.message}</div>
                ))}
              </div>
            )}

            <div className="cf-detail-grid">
              <div>
                <div className="cf-detail-item__label">Venue</div>
                <div className="cf-detail-item__value">{eventDetails.event.venue}</div>
              </div>
              <div>
                <div className="cf-detail-item__label">Guests & Meal</div>
                <div className="cf-detail-item__value">
                  {eventDetails.event.guestCount} ({eventDetails.event.mealType})
                </div>
              </div>
              <div>
                <div className="cf-detail-item__label">Prep Deadline</div>
                <div className="cf-detail-item__value">
                  {eventDetails.event.prepDeadline
                    ? new Date(eventDetails.event.prepDeadline).toLocaleString('en-IN')
                    : 'Not explicitly set'}
                </div>
              </div>
              <div>
                <div className="cf-detail-item__label">Lead Coordinator</div>
                <div className="cf-detail-item__value">
                  {eventDetails.event.assignedLead?.name || eventDetails.event.assignedLeadId?.name || 'Unassigned'}
                </div>
              </div>
            </div>

            {canManageEvents && (
              <div
                style={{
                  padding: 'var(--space-3)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-bg-subtle)',
                }}
              >
                <div
                  style={{
                    fontSize: 'var(--text-xs)',
                    fontWeight: 'var(--font-semibold)',
                    marginBottom: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <ListChecks size={14} />
                  Generate Tasks from Configurable Template
                </div>
                {templates.length === 0 ? (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    No prep templates found. Create one in Staff & Tasks → Prep Templates.
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                    <Select
                      aria-label="Select prep template"
                      value={selectedTemplateId}
                      onChange={(e) => setSelectedTemplateId(e.target.value)}
                      style={{ flex: 1 }}
                    >
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name} ({tpl.steps.length} steps)
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={generatingTasks}
                      onClick={handleGenerateTasks}
                    >
                      Generate
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div>
              <div className="cf-detail-item__label" style={{ marginBottom: 8 }}>
                Preparation Tasks ({eventDetails.tasks.length})
              </div>
              <Table
                keyField="id"
                columns={[
                  { key: 'title', header: 'Task' },
                  {
                    key: 'assignedToName',
                    header: 'Assignee',
                    render: (r) => r.assignedToName || 'Unassigned',
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (r) => (
                      <Badge variant={getStatusBadgeVariant(r.status)}>{r.status}</Badge>
                    ),
                  },
                ]}
                data={eventDetails.tasks}
                emptyTitle="No prep tasks linked yet"
              />
            </div>
          </div>
        )}
      </DetailDrawer>

      {/* Create Event Modal */}
      <Modal
        isOpen={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title="Schedule Catering Event"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEventModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingEvent} onClick={handleCreateEvent}>
              Create Event
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreateEvent} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {eventError && (
            <div className="cf-field__error" role="alert">
              {eventError}
            </div>
          )}
          <div className="cf-form-grid">
            <FormField id="ev-title" label="Event Title" required>
              <Input
                id="ev-title"
                value={eventForm.title}
                onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                placeholder="e.g. River Bay Wedding Dinner"
              />
            </FormField>
            <FormField id="ev-type" label="Event Type" required>
              <Input
                id="ev-type"
                value={eventForm.eventType}
                onChange={(e) => setEventForm({ ...eventForm, eventType: e.target.value })}
              />
            </FormField>
            <FormField id="ev-date" label="Event Date" required>
              <Input
                id="ev-date"
                type="date"
                value={eventForm.eventDate}
                onChange={(e) => setEventForm({ ...eventForm, eventDate: e.target.value })}
              />
            </FormField>
            <FormField id="ev-time" label="Start Time" required>
              <Input
                id="ev-time"
                type="time"
                value={eventForm.startTime}
                onChange={(e) => setEventForm({ ...eventForm, startTime: e.target.value })}
              />
            </FormField>
            <FormField id="ev-venue" label="Venue" required>
              <Input
                id="ev-venue"
                value={eventForm.venue}
                onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })}
              />
            </FormField>
            <FormField id="ev-guests" label="Guest Count" required>
              <Input
                id="ev-guests"
                type="number"
                min="1"
                value={eventForm.guestCount}
                onChange={(e) => setEventForm({ ...eventForm, guestCount: e.target.value })}
              />
            </FormField>
            <FormField id="ev-meal" label="Meal Type">
              <Select
                id="ev-meal"
                value={eventForm.mealType}
                onChange={(e) => setEventForm({ ...eventForm, mealType: e.target.value })}
              >
                <option value="Breakfast">Breakfast</option>
                <option value="Lunch">Lunch</option>
                <option value="Dinner">Dinner</option>
                <option value="Snacks / High Tea">Snacks / High Tea</option>
              </Select>
            </FormField>
            <FormField id="ev-lead" label="Assign Lead Staff">
              <Select
                id="ev-lead"
                value={eventForm.assignedLeadId}
                onChange={(e) => setEventForm({ ...eventForm, assignedLeadId: e.target.value })}
              >
                <option value="">-- Optional Lead --</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({formatLabel(s.availability?.status || 'available')})
                  </option>
                ))}
              </Select>
            </FormField>
          </div>

          <FormField id="ev-prep" label="Preparation Deadline">
            <Input
              id="ev-prep"
              type="datetime-local"
              value={eventForm.prepDeadline}
              onChange={(e) => setEventForm({ ...eventForm, prepDeadline: e.target.value })}
            />
          </FormField>

          <FormField id="ev-notes" label="Notes">
            <Textarea
              id="ev-notes"
              value={eventForm.notes}
              onChange={(e) => setEventForm({ ...eventForm, notes: e.target.value })}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
}
