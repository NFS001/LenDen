import { useId, useState, type ComponentPropsWithoutRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useLocale } from '../locale';

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type'> & {
  label: string;
  labelClassName?: string;
};

export function PasswordField({ label, labelClassName, id, ...props }: Props) {
  const { t } = useLocale();
  const [visible, setVisible] = useState(false);
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const action = t(visible ? 'Hide password' : 'Show password');
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="password-field">
      <label className={labelClassName} htmlFor={inputId}>{label}</label>
      <div className="password-control">
        <input {...props} id={inputId} type={visible ? 'text' : 'password'}
          autoCapitalize="none" spellCheck={false} />
        <button type="button" className="password-toggle" aria-label={action}
          title={action} aria-controls={inputId}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setVisible(value => !value)}>
          <Icon size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
