import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Dialog as PrimitiveDialog, Label as PrimitiveLabel, Select as PrimitiveSelect } from "radix-ui";
import { twMerge } from "tailwind-merge";

const classes = (...parts: (string | undefined | false)[]) => twMerge(parts.filter(Boolean).join(" "));
const control = "rounded-md border text-sm shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50";
const inputAppearance = "border-border bg-surface text-foreground";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  loading?: boolean;
}
const buttonVariants = {
  primary: "border-accent bg-accent text-accent-foreground hover:bg-accent-hover",
  secondary: "border-border bg-surface text-foreground hover:bg-muted",
  ghost: "border-transparent bg-transparent text-foreground shadow-none hover:bg-muted",
  danger: "border-danger bg-danger text-danger-foreground hover:opacity-90",
};
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = "primary", loading, disabled, className, children, type = "button", ...props }, ref) {
  return <button {...props} ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={classes(control, "inline-flex min-h-9 items-center justify-center gap-2 px-3 py-1.5 font-medium", buttonVariants[variant], className)}>
    {loading && <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />}{children}
  </button>;
});

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input {...props} ref={ref} className={classes(control, inputAppearance, "min-h-9 w-full px-3 py-1.5 placeholder:text-subtle aria-invalid:border-danger", className)} />;
});

export const Label = forwardRef<HTMLLabelElement, ComponentPropsWithoutRef<typeof PrimitiveLabel.Root>>(function Label({ className, ...props }, ref) {
  return <PrimitiveLabel.Root {...props} ref={ref} className={classes("block text-sm font-medium text-foreground", className)} />;
});

export interface SelectOption { value: string; label: string; disabled?: boolean }
export interface SelectProps {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}
export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select({ id, options, placeholder = "Select…", className, "aria-label": label, "aria-describedby": description, "aria-invalid": invalid, ...props }, ref) {
  return <PrimitiveSelect.Root {...props}>
    <PrimitiveSelect.Trigger ref={ref} id={id} aria-label={label} aria-describedby={description} aria-invalid={invalid} className={classes(control, inputAppearance, "flex min-h-9 w-full items-center justify-between gap-3 px-3 py-1.5", className)}>
      <PrimitiveSelect.Value placeholder={placeholder} /><PrimitiveSelect.Icon aria-hidden="true"><Chevron /></PrimitiveSelect.Icon>
    </PrimitiveSelect.Trigger>
    <PrimitiveSelect.Portal><PrimitiveSelect.Content position="popper" sideOffset={5} className="z-dropdown max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-surface p-1 text-sm text-foreground shadow-lg">
      <PrimitiveSelect.ScrollUpButton className="flex justify-center p-1"><Chevron up /></PrimitiveSelect.ScrollUpButton>
      <PrimitiveSelect.Viewport>{options.map(option => <PrimitiveSelect.Item key={option.value} value={option.value} disabled={option.disabled} className="relative flex cursor-default select-none items-center rounded px-7 py-2 outline-none data-[highlighted]:bg-muted data-[disabled]:opacity-40">
        <PrimitiveSelect.ItemIndicator className="absolute left-2" aria-hidden="true">✓</PrimitiveSelect.ItemIndicator><PrimitiveSelect.ItemText>{option.label}</PrimitiveSelect.ItemText>
      </PrimitiveSelect.Item>)}</PrimitiveSelect.Viewport>
      <PrimitiveSelect.ScrollDownButton className="flex justify-center p-1"><Chevron /></PrimitiveSelect.ScrollDownButton>
    </PrimitiveSelect.Content></PrimitiveSelect.Portal>
  </PrimitiveSelect.Root>;
});

export interface DialogProps {
  title: string;
  description: string;
  trigger?: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
export function Dialog({ title, description, trigger, children, open, onOpenChange }: DialogProps) {
  return <PrimitiveDialog.Root open={open} onOpenChange={onOpenChange}>
    {trigger && <PrimitiveDialog.Trigger asChild>{trigger}</PrimitiveDialog.Trigger>}
    <PrimitiveDialog.Portal>
      <PrimitiveDialog.Overlay className="fixed inset-0 z-overlay bg-black/35" />
      <PrimitiveDialog.Content className="fixed left-1/2 top-1/2 z-dialog max-h-[85vh] w-[calc(100%_-_2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border border-border bg-surface p-6 text-foreground shadow-2xl outline-none">
        <PrimitiveDialog.Title className="pr-8 text-base font-semibold">{title}</PrimitiveDialog.Title>
        <PrimitiveDialog.Description className="mt-1 text-sm text-subtle">{description}</PrimitiveDialog.Description>
        <PrimitiveDialog.Close asChild><Button variant="ghost" aria-label="Close dialog" className="absolute right-3 top-3 size-8 min-h-8 px-0"><span aria-hidden="true">×</span></Button></PrimitiveDialog.Close>
        <div className="mt-5">{children}</div>
      </PrimitiveDialog.Content>
    </PrimitiveDialog.Portal>
  </PrimitiveDialog.Root>;
}

type Tone = "neutral" | "success" | "warning" | "danger";
const tones: Record<Tone, string> = { neutral: "bg-muted text-subtle", success: "bg-success-soft text-success", warning: "bg-warning-soft text-warning", danger: "bg-danger-soft text-danger" };
export function StatusBadge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={classes("inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium", tones[tone])}><span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{children}</span>;
}
export function Notice({ tone = "neutral", title, children, action }: { tone?: Tone; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div role={tone === "danger" ? "alert" : "status"} className={classes("rounded-lg border border-border p-4 text-sm", tones[tone])}>
    <p className="font-medium">{title}</p>{children && <div className="mt-1">{children}</div>}{action && <div className="mt-3">{action}</div>}
  </div>;
}
export function Spinner({ label = "Loading" }: { label?: string }) {
  return <span role="status" className="inline-flex items-center gap-2 text-sm text-subtle"><span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />{label}</span>;
}
function Chevron({ up = false }: { up?: boolean }) {
  return <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className={up ? "rotate-180" : undefined}><path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
