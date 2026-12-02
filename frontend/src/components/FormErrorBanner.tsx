/**
 * FormErrorBanner.tsx
 *
 * Consistent accessible alert banner for form submission & validation errors.
 */
import { AlertCircle } from 'lucide-react';

interface FormErrorBannerProps {
  message?: string | null;
}

export default function FormErrorBanner({ message }: FormErrorBannerProps) {
  if (!message) return null;

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 bg-red-50 border border-red-300 text-red-900 rounded-lg px-3.5 py-2.5 text-xs font-medium"
    >
      <AlertCircle size={15} className="text-red-600 mt-0.5 flex-shrink-0" />
      <span>{message}</span>
    </div>
  );
}
