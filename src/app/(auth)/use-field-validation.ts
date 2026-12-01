import { useState, type FocusEvent, type FormEvent } from 'react';

function supportsUserInvalid(el: HTMLInputElement): boolean {
  try {
    return typeof CSS !== 'undefined' && CSS.supports('selector(:user-invalid)') && el.matches(':user-invalid');
  } catch {
    return false;
  }
}

/** Syncs native :user-invalid and failed-submit invalid events with aria-invalid ("true" | "false"). */
export function useFieldValidation<K extends string>() {
  const [invalid, setInvalid] = useState<Partial<Record<K, boolean>>>({});

  const onFieldBlur = (key: K) => (e: FocusEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const isBad = supportsUserInvalid(el);
    setInvalid((prev) => (prev[key] === isBad ? prev : { ...prev, [key]: isBad }));
  };

  const syncFieldIfTouched = (key: K, el: HTMLInputElement) => {
    if (invalid[key] && el.validity.valid) {
      setInvalid((prev) => ({ ...prev, [key]: false }));
    }
  };

  const onFormInvalid = (e: FormEvent<HTMLFormElement>) => {
    const target = e.target;
    if (target instanceof HTMLInputElement && target.name) {
      const key = target.name as K;
      setInvalid((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
    }
  };

  const validateForm = (form: HTMLFormElement, keys: readonly K[]): boolean => {
    if (form.checkValidity()) return true;
    const next: Partial<Record<K, boolean>> = {};
    let firstInvalid: HTMLInputElement | null = null;
    for (const key of keys) {
      const input = form.elements.namedItem(key) as HTMLInputElement | null;
      if (input) {
        const isBad = !input.validity.valid;
        next[key] = isBad;
        if (isBad && !firstInvalid) firstInvalid = input;
      }
    }
    setInvalid(next);
    firstInvalid?.focus();
    return false;
  };

  return { invalid, onFieldBlur, syncFieldIfTouched, onFormInvalid, validateForm };
}
