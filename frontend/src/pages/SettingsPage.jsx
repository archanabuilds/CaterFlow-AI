import { useCallback, useEffect, useState } from 'react';
import { Bell, Building2, Copy, MailPlus, Scale, Shield, UserPlus, Users } from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  FormField,
  Input,
  Select,
  Table,
  Tabs,
} from '../components/ui';
import { ROLE_LABELS } from '../config/permissions';
import { useCateringData } from '../hooks/useCateringData';
import { useToast } from '../hooks/useToast';
import { businessApi } from '../services/api';

const PERMISSION_LABELS = {
  manageOrders: 'Manage Orders',
  manageRecipes: 'Manage Menu & Recipes',
  adjustInventory: 'Adjust Inventory',
  approvePurchases: 'Approve Purchases',
  manageStaff: 'Manage Staff & Tasks',
  editSettings: 'Edit Business Settings',
};

export default function SettingsPage() {
  const { settings, updateSettings, updateRolePermission } = useCateringData();
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState('profile');
  const [profile, setProfile] = useState(settings.businessProfile);
  const [profileError, setProfileError] = useState('');
  const [prefs, setPrefs] = useState(settings.preferences);

  // Live backend staff & invitation management (Owner only)
  const [staffList, setStaffList] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [latestInviteToken, setLatestInviteToken] = useState('');

  const [newStaff, setNewStaff] = useState({
    name: '',
    email: '',
    password: '',
    role: 'kitchen_staff',
    phone: '',
    shift: 'Day (09:00 - 18:00)',
  });

  const [inviteForm, setInviteForm] = useState({
    name: '',
    email: '',
    role: 'inventory_staff',
    phone: '',
    shift: 'Day (09:00 - 18:00)',
  });

  const loadStaffAndInvites = useCallback(async () => {
    setStaffLoading(true);
    try {
      const [staffRes, invitesRes] = await Promise.all([
        businessApi.listStaff(),
        businessApi.listInvitations(),
      ]);
      setStaffList(staffRes.data || []);
      setInvitations(invitesRes.data || []);
    } catch (err) {
      addToast({
        title: 'Unable to load staff records',
        message: err.message,
        variant: 'error',
      });
    } finally {
      setStaffLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    if (activeTab === 'staff') {
      loadStaffAndInvites();
    }
  }, [activeTab, loadStaffAndInvites]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!profile.businessName.trim() || !profile.email.trim() || !profile.phone.trim()) {
      setProfileError('Business name, phone, and email are required.');
      return;
    }
    setProfileError('');
    try {
      await businessApi.updateProfile({
        name: profile.businessName.trim(),
        branchCity: profile.branchCity.trim(),
        address: profile.address.trim(),
        gstin: profile.gstin.trim(),
        phone: profile.phone.trim(),
        email: profile.email.trim(),
        dailyCapacityGuests: Number(profile.dailyCapacityGuests) || 1000,
      });
    } catch {
      // Also update local state cleanly
    }
    updateSettings('businessProfile', {
      ...profile,
      dailyCapacityGuests: Number(profile.dailyCapacityGuests) || 1000,
    });
    addToast({
      title: 'Business profile saved',
      message: `${profile.businessName} profile updated.`,
      variant: 'success',
    });
  };

  const handleSavePreferences = async (e) => {
    e.preventDefault();
    const payload = {
      ...prefs,
      defaultPrepLeadHours: Number(prefs.defaultPrepLeadHours) || 24,
      gstRatePercent: Number(prefs.gstRatePercent) || 5,
      requireApprovalAboveInr: Number(prefs.requireApprovalAboveInr) || 0,
    };
    try {
      await businessApi.updateProfile({ preferences: payload });
    } catch {
      // Fallback to local state
    }
    updateSettings('preferences', payload);
    addToast({
      title: 'Preferences saved',
      message: 'Currency, units, and operational thresholds updated.',
      variant: 'success',
    });
  };

  const handleCreateStaff = async (e) => {
    e.preventDefault();
    if (!newStaff.name.trim() || !newStaff.email.trim() || newStaff.password.length < 6) {
      addToast({
        title: 'Validation error',
        message: 'Name, valid email, and password (min 6 chars) are required.',
        variant: 'error',
      });
      return;
    }
    try {
      const res = await businessApi.createStaff({
        ...newStaff,
        name: newStaff.name.trim(),
        email: newStaff.email.trim(),
      });
      setStaffList((prev) => [res.data, ...prev]);
      setNewStaff({
        name: '',
        email: '',
        password: '',
        role: 'kitchen_staff',
        phone: '',
        shift: 'Day (09:00 - 18:00)',
      });
      addToast({
        title: 'Staff account created',
        message: `${res.data.name} (${ROLE_LABELS[res.data.role]}) can now sign in.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({ title: 'Creation failed', message: err.message, variant: 'error' });
    }
  };

  const handleSendInvite = async (e) => {
    e.preventDefault();
    if (!inviteForm.name.trim() || !inviteForm.email.trim()) {
      addToast({
        title: 'Validation error',
        message: 'Staff name and email are required to create an invitation.',
        variant: 'error',
      });
      return;
    }
    try {
      const res = await businessApi.createInvitation({
        ...inviteForm,
        name: inviteForm.name.trim(),
        email: inviteForm.email.trim(),
      });
      setLatestInviteToken(res.data?.inviteToken || '');
      setInviteForm({
        name: '',
        email: '',
        role: 'inventory_staff',
        phone: '',
        shift: 'Day (09:00 - 18:00)',
      });
      await loadStaffAndInvites();
      addToast({
        title: 'Invitation generated',
        message: 'Share the generated invite link or token with the staff member.',
        variant: 'success',
      });
    } catch (err) {
      addToast({ title: 'Invite failed', message: err.message, variant: 'error' });
    }
  };

  const handleRoleChange = async (staffId, role) => {
    try {
      const res = await businessApi.updateStaff(staffId, { role });
      setStaffList((prev) => prev.map((s) => (s.id === staffId ? res.data : s)));
      addToast({ title: 'Role updated', message: `Assigned ${ROLE_LABELS[role]}.`, variant: 'info' });
    } catch (err) {
      addToast({ title: 'Update failed', message: err.message, variant: 'error' });
    }
  };

  const handleToggleActive = async (member) => {
    try {
      const res = await businessApi.updateStaff(member.id, { isActive: !member.isActive });
      setStaffList((prev) => prev.map((s) => (s.id === member.id ? res.data : s)));
      addToast({
        title: res.data.isActive ? 'Account activated' : 'Account deactivated',
        message: member.email,
        variant: 'info',
      });
    } catch (err) {
      addToast({ title: 'Update failed', message: err.message, variant: 'error' });
    }
  };

  return (
    <div className="cf-stack">
      <PageHeader
        title="Settings"
        subtitle="Owner-only business profile, user management, staff invitations, permissions, and preferences."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Settings' }]}
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'profile', label: 'Business Profile', icon: Building2 },
          { id: 'staff', label: 'User & Staff Access', icon: Users, count: staffList.length },
          { id: 'roles', label: 'Roles & Permissions', icon: Shield },
          { id: 'notifications', label: 'Notifications', icon: Bell },
          { id: 'units', label: 'Currency & Units', icon: Scale },
        ]}
      />

      {activeTab === 'profile' && (
        <Card>
          <form onSubmit={handleSaveProfile}>
            <CardHeader
              title="Business Profile"
              description="Registered catering entity details used across quotations and reports"
            />
            <CardBody>
              <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
                {profileError && (
                  <div className="cf-field__error" role="alert">
                    {profileError}
                  </div>
                )}
                <div className="cf-form-grid">
                  <FormField id="bp-name" label="Business Name" required>
                    <Input
                      id="bp-name"
                      value={profile.businessName}
                      onChange={(e) => setProfile({ ...profile, businessName: e.target.value })}
                    />
                  </FormField>
                  <FormField id="bp-city" label="City / Region">
                    <Input
                      id="bp-city"
                      value={profile.branchCity}
                      onChange={(e) => setProfile({ ...profile, branchCity: e.target.value })}
                    />
                  </FormField>
                  <FormField id="bp-phone" label="Operations Phone" required>
                    <Input
                      id="bp-phone"
                      value={profile.phone}
                      onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                    />
                  </FormField>
                  <FormField id="bp-email" label="Operations Email" required>
                    <Input
                      id="bp-email"
                      type="email"
                      value={profile.email}
                      onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                    />
                  </FormField>
                  <FormField id="bp-gst" label="GSTIN">
                    <Input
                      id="bp-gst"
                      value={profile.gstin}
                      onChange={(e) => setProfile({ ...profile, gstin: e.target.value })}
                    />
                  </FormField>
                  <FormField id="bp-cap" label="Daily Kitchen Capacity (Guests)">
                    <Input
                      id="bp-cap"
                      type="number"
                      value={profile.dailyCapacityGuests}
                      onChange={(e) =>
                        setProfile({ ...profile, dailyCapacityGuests: e.target.value })
                      }
                    />
                  </FormField>
                </div>
                <FormField id="bp-addr" label="Address">
                  <Input
                    id="bp-addr"
                    value={profile.address}
                    onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                  />
                </FormField>
              </div>
            </CardBody>
            <CardFooter>
              <Button type="submit" variant="primary">
                Save Business Profile
              </Button>
            </CardFooter>
          </form>
        </Card>
      )}

      {activeTab === 'staff' && (
        <div className="cf-stack" style={{ gap: 'var(--space-6)' }}>
          <div className="cf-grid-2">
            <Card>
              <form onSubmit={handleSendInvite}>
                <CardHeader
                  title="Invite Staff Member"
                  description="Generate an expiring invite link for a Manager, Kitchen Staff, or Inventory Staff member"
                />
                <CardBody>
                  <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                    <FormField id="inv-name" label="Staff Name" required>
                      <Input
                        id="inv-name"
                        value={inviteForm.name}
                        onChange={(e) => setInviteForm({ ...inviteForm, name: e.target.value })}
                      />
                    </FormField>
                    <FormField id="inv-email" label="Email" required>
                      <Input
                        id="inv-email"
                        type="email"
                        value={inviteForm.email}
                        onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                      />
                    </FormField>
                    <FormField id="inv-role" label="Assigned Role">
                      <Select
                        id="inv-role"
                        value={inviteForm.role}
                        onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                      >
                        <option value="manager">Manager</option>
                        <option value="kitchen_staff">Kitchen Staff</option>
                        <option value="inventory_staff">Inventory Staff</option>
                      </Select>
                    </FormField>
                    {latestInviteToken && (
                      <div
                        style={{
                          padding: 'var(--space-3)',
                          borderRadius: 'var(--radius-md)',
                          backgroundColor: 'var(--color-primary-soft)',
                          border: '1px solid var(--color-primary-border)',
                          fontSize: 'var(--text-xs)',
                        }}
                      >
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>
                          Invite Link Generated:
                        </div>
                        <div style={{ wordBreak: 'break-all', marginBottom: 8 }}>
                          {`${window.location.origin}/accept-invite?token=${latestInviteToken}`}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          leftIcon={<Copy size={13} />}
                          onClick={() => {
                            navigator.clipboard?.writeText(
                              `${window.location.origin}/accept-invite?token=${latestInviteToken}`
                            );
                            addToast({ title: 'Invite link copied', variant: 'info' });
                          }}
                        >
                          Copy Invite URL
                        </Button>
                      </div>
                    )}
                  </div>
                </CardBody>
                <CardFooter>
                  <Button type="submit" variant="primary" leftIcon={<MailPlus size={15} />}>
                    Generate Invitation
                  </Button>
                </CardFooter>
              </form>
            </Card>

            <Card>
              <form onSubmit={handleCreateStaff}>
                <CardHeader
                  title="Create Staff Account Directly"
                  description="Provision login credentials immediately for team members"
                />
                <CardBody>
                  <div className="cf-form-grid">
                    <FormField id="set-stf-name" label="Name" required>
                      <Input
                        id="set-stf-name"
                        value={newStaff.name}
                        onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                      />
                    </FormField>
                    <FormField id="set-stf-role" label="Role">
                      <Select
                        id="set-stf-role"
                        value={newStaff.role}
                        onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}
                      >
                        <option value="manager">Manager</option>
                        <option value="kitchen_staff">Kitchen Staff</option>
                        <option value="inventory_staff">Inventory Staff</option>
                      </Select>
                    </FormField>
                    <FormField id="set-stf-email" label="Email" required>
                      <Input
                        id="set-stf-email"
                        type="email"
                        value={newStaff.email}
                        onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                      />
                    </FormField>
                    <FormField id="set-stf-pass" label="Initial Password" required>
                      <Input
                        id="set-stf-pass"
                        type="password"
                        value={newStaff.password}
                        onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                      />
                    </FormField>
                  </div>
                </CardBody>
                <CardFooter>
                  <Button type="submit" variant="outline" leftIcon={<UserPlus size={15} />}>
                    Create Staff Account
                  </Button>
                </CardFooter>
              </form>
            </Card>
          </div>

          <Table
            loading={staffLoading}
            columns={[
              { key: 'name', header: 'Name' },
              { key: 'email', header: 'Email' },
              {
                key: 'role',
                header: 'Role',
                render: (row) =>
                  row.role === 'owner' ? (
                    <Badge variant="success">Owner</Badge>
                  ) : (
                    <Select
                      aria-label={`Role for ${row.name}`}
                      value={row.role}
                      style={{ width: 160, height: 32 }}
                      onChange={(e) => handleRoleChange(row.id, e.target.value)}
                    >
                      <option value="manager">Manager</option>
                      <option value="kitchen_staff">Kitchen Staff</option>
                      <option value="inventory_staff">Inventory Staff</option>
                    </Select>
                  ),
              },
              {
                key: 'isActive',
                header: 'Status',
                render: (row) => (
                  <Badge variant={row.isActive ? 'success' : 'danger'} dot>
                    {row.isActive ? 'Active' : 'Disabled'}
                  </Badge>
                ),
              },
              {
                key: 'actions',
                header: 'Access',
                render: (row) =>
                  row.role === 'owner' ? (
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                      Primary Owner
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant={row.isActive ? 'outline' : 'primary'}
                      onClick={() => handleToggleActive(row)}
                    >
                      {row.isActive ? 'Disable' : 'Reactivate'}
                    </Button>
                  ),
              },
            ]}
            data={staffList}
            emptyTitle="No staff accounts found"
            emptyDescription="Create or invite staff members above."
          />

          {invitations.length > 0 && (
            <Card>
              <CardHeader title="Recent Invitations" description="Pending and accepted staff invites" />
              <CardBody>
                <Table
                  keyField="id"
                  columns={[
                    { key: 'name', header: 'Name' },
                    { key: 'email', header: 'Email' },
                    { key: 'role', header: 'Role', render: (r) => ROLE_LABELS[r.role] || r.role },
                    {
                      key: 'status',
                      header: 'Status',
                      render: (r) => (
                        <Badge variant={r.status === 'accepted' ? 'success' : 'warning'}>
                          {r.status}
                        </Badge>
                      ),
                    },
                  ]}
                  data={invitations}
                />
              </CardBody>
            </Card>
          )}
        </div>
      )}

      {activeTab === 'roles' && (
        <div className="cf-grid-2">
          {settings.rolesMatrix.map((entry) => (
            <Card key={entry.role}>
              <CardHeader title={entry.role} description={entry.description} />
              <CardBody>
                {Object.entries(PERMISSION_LABELS).map(([permKey, label]) => (
                  <label key={permKey} className="cf-switch-row" style={{ cursor: 'pointer' }}>
                    <span style={{ fontSize: 'var(--text-sm)' }}>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(entry.permissions[permKey])}
                      onChange={(e) => {
                        updateRolePermission(entry.role, permKey, e.target.checked);
                        addToast({
                          title: 'Permission updated',
                          message: `${entry.role}: ${label}`,
                          variant: 'info',
                        });
                      }}
                    />
                  </label>
                ))}
              </CardBody>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'notifications' && (
        <Card>
          <CardHeader
            title="Notification Settings"
            description="Control operational alert triggers across inventory, calendar, and approvals"
          />
          <CardBody>
            {[
              {
                key: 'lowStockAlerts',
                title: 'Low-Stock Alerts',
                desc: 'Notify when any ingredient drops at or below minimum threshold.',
              },
              {
                key: 'calendarOverlapWarnings',
                title: 'Calendar Overlap Warnings',
                desc: 'Alert when two or more catering events are scheduled on the same date.',
              },
              {
                key: 'purchaseApprovalRequests',
                title: 'Purchase Approval Requests',
                desc: 'Notify owners when new procurement requests await approval.',
              },
              {
                key: 'overdueTaskReminders',
                title: 'Overdue Task Reminders',
                desc: 'Flag kitchen or logistics tasks past their scheduled deadline.',
              },
              {
                key: 'dailyMorningDigest',
                title: 'Daily 07:00 AM Operations Digest',
                desc: 'Send morning summary of prep checklists and scheduled deliveries.',
              },
            ].map((item) => (
              <label key={item.key} className="cf-switch-row" style={{ cursor: 'pointer' }}>
                <div>
                  <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-semibold)' }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    {item.desc}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.notifications[item.key])}
                  onChange={(e) => {
                    updateSettings('notifications', { [item.key]: e.target.checked });
                    addToast({
                      title: 'Notification preference updated',
                      message: item.title,
                      variant: 'info',
                    });
                  }}
                />
              </label>
            ))}
          </CardBody>
        </Card>
      )}

      {activeTab === 'units' && (
        <Card>
          <form onSubmit={handleSavePreferences}>
            <CardHeader
              title="Currency, Units & Business Preferences"
              description="Standard measurement units and approval guardrails"
            />
            <CardBody>
              <div className="cf-form-grid">
                <FormField id="pref-currency" label="Currency">
                  <Select
                    id="pref-currency"
                    value={prefs.currency}
                    onChange={(e) => setPrefs({ ...prefs, currency: e.target.value })}
                  >
                    <option value="INR">INR (₹ — Indian Rupee)</option>
                    <option value="USD">USD ($ — US Dollar)</option>
                  </Select>
                </FormField>
                <FormField id="pref-weight" label="Default Weight Unit">
                  <Select
                    id="pref-weight"
                    value={prefs.weightUnit}
                    onChange={(e) => setPrefs({ ...prefs, weightUnit: e.target.value })}
                  >
                    <option value="kg">Kilograms (kg)</option>
                    <option value="g">Grams (g)</option>
                  </Select>
                </FormField>
                <FormField id="pref-volume" label="Default Volume Unit">
                  <Select
                    id="pref-volume"
                    value={prefs.volumeUnit}
                    onChange={(e) => setPrefs({ ...prefs, volumeUnit: e.target.value })}
                  >
                    <option value="L">Liters (L)</option>
                    <option value="ml">Milliliters (ml)</option>
                  </Select>
                </FormField>
                <FormField id="pref-lead" label="Default Prep Lead Time (Hours)">
                  <Input
                    id="pref-lead"
                    type="number"
                    min="1"
                    value={prefs.defaultPrepLeadHours}
                    onChange={(e) =>
                      setPrefs({ ...prefs, defaultPrepLeadHours: e.target.value })
                    }
                  />
                </FormField>
                <FormField id="pref-gst" label="Default Catering GST (%)">
                  <Input
                    id="pref-gst"
                    type="number"
                    min="0"
                    value={prefs.gstRatePercent}
                    onChange={(e) => setPrefs({ ...prefs, gstRatePercent: e.target.value })}
                  />
                </FormField>
                <FormField
                  id="pref-approval"
                  label="Mandatory Purchase Approval Threshold (₹)"
                >
                  <Input
                    id="pref-approval"
                    type="number"
                    min="0"
                    value={prefs.requireApprovalAboveInr}
                    onChange={(e) =>
                      setPrefs({ ...prefs, requireApprovalAboveInr: e.target.value })
                    }
                  />
                </FormField>
              </div>
            </CardBody>
            <CardFooter>
              <Button type="submit" variant="primary">
                Save Preferences
              </Button>
            </CardFooter>
          </form>
        </Card>
      )}
    </div>
  );
}
