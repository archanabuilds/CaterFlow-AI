import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button, FormField, Input } from '../ui';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';

export default function OwnerRegistrationForm({ onSuccess }) {
  const { registerOwner } = useAuth();
  const { addToast } = useToast();

  const [form, setForm] = useState({
    businessName: 'Annapurna Catering',
    branchCity: 'Rajahmundry, Andhra Pradesh',
    name: '',
    email: '',
    phone: '',
    password: '',
    registrationKey: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (
      !form.businessName.trim() ||
      !form.name.trim() ||
      !form.email.trim() ||
      form.password.length < 6
    ) {
      setError('Business name, owner name, valid email, and 6+ char password are required.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const result = await registerOwner({
        ...form,
        businessName: form.businessName.trim(),
        name: form.name.trim(),
        email: form.email.trim(),
        registrationKey: form.registrationKey.trim() || undefined,
      });
      addToast({
        title: 'Owner account created',
        message: 'Business workspace initialized.',
        variant: 'success',
      });
      if (typeof onSuccess === 'function') {
        onSuccess(result);
      }
    } catch (err) {
      setError(err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
      {error && (
        <div
          role="alert"
          style={{
            padding: 'var(--space-3)',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-danger-bg)',
            color: 'var(--color-danger)',
            fontSize: 'var(--text-sm)',
          }}
        >
          {error}
        </div>
      )}

      <div className="cf-form-grid">
        <FormField id="reg-biz" label="Business Name" required>
          <Input
            id="reg-biz"
            value={form.businessName}
            onChange={(e) => setForm({ ...form, businessName: e.target.value })}
          />
        </FormField>
        <FormField id="reg-city" label="City / Branch">
          <Input
            id="reg-city"
            value={form.branchCity}
            onChange={(e) => setForm({ ...form, branchCity: e.target.value })}
          />
        </FormField>
        <FormField id="reg-name" label="Owner Name" required>
          <Input
            id="reg-name"
            placeholder="Full name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </FormField>
        <FormField id="reg-phone" label="Phone">
          <Input
            id="reg-phone"
            placeholder="10-digit mobile number"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </FormField>
      </div>

      <FormField id="reg-email" label="Owner Email" required>
        <Input
          id="reg-email"
          type="email"
          placeholder="owner@yourcatering.com"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
      </FormField>

      <FormField id="reg-pass" label="Password (min 6 characters)" required>
        <Input
          id="reg-pass"
          type="password"
          placeholder="At least 6 characters"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
      </FormField>

      <FormField
        id="reg-key"
        label="Owner Registration Key (optional)"
        hint="Leave blank unless OWNER_REGISTRATION_KEY is enforced on the server."
      >
        <Input
          id="reg-key"
          value={form.registrationKey}
          onChange={(e) => setForm({ ...form, registrationKey: e.target.value })}
        />
      </FormField>

      <Button
        type="submit"
        variant="primary"
        loading={submitting}
        leftIcon={<ShieldCheck size={16} />}
        style={{ width: '100%' }}
      >
        Create Owner Account
      </Button>
    </form>
  );
}
