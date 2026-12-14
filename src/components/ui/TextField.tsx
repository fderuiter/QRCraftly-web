import React, { useState } from 'react';
import { Button } from './Button';
import { Eye, EyeOff } from 'lucide-react';
import { FormFieldContainer, splitFieldProps, type BaseFieldProps } from './FieldWrapper';
import { TEXT_FIELD_CLASSES, ERROR_INPUT_CLASSES, mergeClasses } from './styles';

interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size' | 'id'>, BaseFieldProps {
  showPasswordToggle?: boolean;
  showCharCount?: boolean;
  ref?: React.Ref<HTMLInputElement>;
}

export function TextField({
  showPasswordToggle,
  type = 'text',
  ref,
  ...rest
}: TextFieldProps) {
  const { containerProps, controlProps, inputClassName = '', error, maxLength, value } =
    splitFieldProps(rest);
  const [showPassword, setShowPassword] = useState(false);
  const effectiveType = showPasswordToggle ? (showPassword ? 'text' : 'password') : type;

  return (
    <FormFieldContainer {...containerProps} className={containerProps.className ?? ''}>
      {({ inputId, describedBy }) => (
        <div className="relative">
          <input
            id={inputId}
            ref={ref}
            type={effectiveType}
            maxLength={maxLength}
            value={value}
            className={mergeClasses(
              TEXT_FIELD_CLASSES,
              error && ERROR_INPUT_CLASSES,
              showPasswordToggle && 'pr-10',
              inputClassName
            )}
            aria-invalid={!!error}
            {...controlProps}
            aria-describedby={describedBy}
          />
          {showPasswordToggle && (
            <Button
              type="button"
              variant="ghost"
              iconOnly
              size="xs"
              shape="round"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute top-1/2 right-2 -translate-y-1/2"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          )}
        </div>
      )}
    </FormFieldContainer>
  );
}

