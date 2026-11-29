import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes, type FieldsetHTMLAttributes, type HTMLAttributes, type TableHTMLAttributes, type ComponentPropsWithoutRef, type ReactNode, type Ref, type UIEventHandler } from "react";
import { Checkbox as PrimitiveCheckbox, Switch as PrimitiveSwitch, Dialog as PrimitiveDialog, Label as PrimitiveLabel, RadioGroup as PrimitiveRadioGroup, Select as PrimitiveSelect, Tabs as PrimitiveTabs } from "radix-ui";
import { twMerge } from "tailwind-merge";

const classes = (...parts: (string | undefined | false)[]) => twMerge(parts.filter(Boolean).join(" "));
const control = "rounded-[var(--control-radius)] border text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50";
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

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea {...props} ref={ref} className={classes(control, inputAppearance, "min-h-24 w-full resize-y px-3 py-2 placeholder:text-subtle aria-invalid:border-danger", className)} />;
});

export type CheckboxProps = Omit<ComponentPropsWithoutRef<typeof PrimitiveCheckbox.Root>, "asChild" | "children">;
export const Checkbox = forwardRef<HTMLButtonElement, CheckboxProps>(function Checkbox({ className, ...props }, ref) {
  return <PrimitiveCheckbox.Root {...props} ref={ref} className={classes(control, inputAppearance, "inline-flex size-4 shrink-0 items-center justify-center rounded data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent data-[state=indeterminate]:text-accent-foreground aria-invalid:border-danger", className)}>
    <PrimitiveCheckbox.Indicator className="text-xs leading-none"><span aria-hidden="true" className="[[data-state=indeterminate]_&]:hidden">✓</span><span aria-hidden="true" className="hidden [[data-state=indeterminate]_&]:inline">−</span></PrimitiveCheckbox.Indicator>
  </PrimitiveCheckbox.Root>;
});

export type SwitchProps = Omit<ComponentPropsWithoutRef<typeof PrimitiveSwitch.Root>, "asChild" | "children">;
/** An immediate on/off setting. Pair it with Label. Use Checkbox for selections that a form submits later. */
export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch({ className, ...props }, ref) {
  return <PrimitiveSwitch.Root {...props} ref={ref} className={classes(control, "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-border bg-muted data-[state=checked]:border-accent data-[state=checked]:bg-accent", className)}>
    <PrimitiveSwitch.Thumb className="block size-4 translate-x-1 rounded-full bg-surface shadow transition-transform data-[state=checked]:translate-x-6 motion-reduce:transition-none" />
  </PrimitiveSwitch.Root>;
});

export interface ChoiceOption { value: string; label: string; disabled?: boolean }
export interface RadioGroupProps extends Omit<ComponentPropsWithoutRef<typeof PrimitiveRadioGroup.Root>, "asChild" | "children"> {
  label: string;
  options: readonly ChoiceOption[];
}
export const RadioGroup = forwardRef<HTMLDivElement, RadioGroupProps>(function RadioGroup({ label, options, className, ...props }, ref) {
  const id = useId();
  return <PrimitiveRadioGroup.Root {...props} ref={ref} aria-label={label} className={classes("flex flex-col gap-2 text-sm text-foreground", className)}>
    {options.map((option, index) => <div key={option.value} className="flex min-h-8 items-center gap-2">
      <PrimitiveRadioGroup.Item id={`${id}-${index}`} value={option.value} disabled={option.disabled} className={classes(control, inputAppearance, "inline-flex size-4 shrink-0 items-center justify-center rounded-full data-[state=checked]:border-accent aria-invalid:border-danger")}>
        <PrimitiveRadioGroup.Indicator className="size-2 rounded-full bg-accent" />
      </PrimitiveRadioGroup.Item><Label htmlFor={`${id}-${index}`} className={option.disabled || props.disabled ? "text-subtle" : undefined}>{option.label}</Label>
    </div>)}
  </PrimitiveRadioGroup.Root>;
});

export interface MultiChoiceProps extends Omit<FieldsetHTMLAttributes<HTMLFieldSetElement>, "children" | "defaultValue" | "onChange"> {
  label: string;
  options: readonly ChoiceOption[];
  value?: readonly string[];
  defaultValue?: readonly string[];
  onValueChange?: (value: string[]) => void;
}
export const MultiChoice = forwardRef<HTMLFieldSetElement, MultiChoiceProps>(function MultiChoice({ label, options, value, defaultValue, onValueChange, disabled, name, className, ...props }, ref) {
  const id = useId();
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const [selected, setSelected] = useState<readonly string[]>(defaultValue ?? []);
  const current = value ?? selected;
  useImperativeHandle(ref, () => fieldset.current!);
  useEffect(() => {
    const form = fieldset.current?.form;
    if (!form || value !== undefined) return;
    function reset(event: Event) {
      // Native reset listeners may cancel the event. Match their final decision.
      queueMicrotask(() => { if (!event.defaultPrevented) setSelected(defaultValue ?? []); });
    }
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [value, defaultValue, props.form]);
  return <fieldset {...props} ref={fieldset} disabled={disabled} className={classes("min-w-0 space-y-2 text-sm text-foreground", className)}>
    <legend className="mb-1 font-medium">{label}</legend>
    {options.map((option, index) => <div key={option.value} className="flex min-h-8 items-center gap-2">
      <Checkbox id={`${id}-${index}`} name={name} value={option.value} form={props.form} disabled={disabled || option.disabled} checked={current.includes(option.value)} onCheckedChange={checked => {
        const next = checked === true ? [...current.filter(item => item !== option.value), option.value] : current.filter(item => item !== option.value);
        if (value === undefined) setSelected(next);
        onValueChange?.(next);
      }} /><Label htmlFor={`${id}-${index}`} className={disabled || option.disabled ? "text-subtle" : undefined}>{option.label}</Label>
    </div>)}
  </fieldset>;
});

export type TabsProps = Omit<ComponentPropsWithoutRef<typeof PrimitiveTabs.Root>, "asChild">;
export const Tabs = forwardRef<HTMLDivElement, TabsProps>(function Tabs({ className, activationMode = "manual", ...props }, ref) {
  return <PrimitiveTabs.Root {...props} ref={ref} activationMode={activationMode} className={classes("min-w-0", className)} />;
});
export type TabsListProps = Omit<ComponentPropsWithoutRef<typeof PrimitiveTabs.List>, "asChild">;
export const TabsList = forwardRef<HTMLDivElement, TabsListProps>(function TabsList({ className, ...props }, ref) {
  return <PrimitiveTabs.List {...props} ref={ref} className={classes("flex max-w-full gap-1 overflow-auto border-b border-border data-[orientation=vertical]:flex-col", className)} />;
});
export type TabsTriggerProps = Omit<ComponentPropsWithoutRef<typeof PrimitiveTabs.Trigger>, "asChild">;
export const TabsTrigger = forwardRef<HTMLButtonElement, TabsTriggerProps>(function TabsTrigger({ className, ...props }, ref) {
  return <PrimitiveTabs.Trigger {...props} ref={ref} className={classes(control, "min-h-9 shrink-0 rounded-b-none border-transparent px-3 py-1.5 text-subtle shadow-none hover:bg-muted data-[state=active]:border-b-accent data-[state=active]:text-accent data-[state=active]:bg-selection data-[state=active]:font-semibold", className)} />;
});
export type TabsContentProps = Omit<ComponentPropsWithoutRef<typeof PrimitiveTabs.Content>, "asChild">;
export const TabsContent = forwardRef<HTMLDivElement, TabsContentProps>(function TabsContent({ className, ...props }, ref) {
  return <PrimitiveTabs.Content {...props} ref={ref} className={classes("min-w-0 py-3 outline-none focus-visible:ring-2 focus-visible:ring-focus", className)} />;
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

export interface DialogProps extends Pick<ComponentPropsWithoutRef<typeof PrimitiveDialog.Content>, "onOpenAutoFocus" | "onCloseAutoFocus" | "onEscapeKeyDown" | "onInteractOutside" | "className"> {
  title: string;
  description: string;
  trigger?: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
export const Dialog = forwardRef<HTMLDivElement, DialogProps>(function Dialog({ title, description, trigger, children, open, onOpenChange, className, ...contentProps }, ref) {
  return <PrimitiveDialog.Root open={open} onOpenChange={onOpenChange}>
    {trigger && <PrimitiveDialog.Trigger asChild>{trigger}</PrimitiveDialog.Trigger>}
    <PrimitiveDialog.Portal>
      <PrimitiveDialog.Overlay className="fixed inset-0 z-overlay bg-black/35" />
      <PrimitiveDialog.Content {...contentProps} ref={ref} className={classes("fixed left-1/2 top-1/2 z-dialog flex max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--pane-radius)] border border-border bg-surface text-foreground shadow-2xl outline-none", className)}>
        <div className="relative shrink-0 p-6 pb-0">
          <PrimitiveDialog.Title className="pr-8 text-base font-semibold">{title}</PrimitiveDialog.Title>
          <PrimitiveDialog.Description className="mt-1 text-sm text-subtle">{description}</PrimitiveDialog.Description>
          <PrimitiveDialog.Close asChild><Button variant="ghost" aria-label="Close dialog" className="absolute right-3 top-3 size-8 min-h-8 px-0"><span aria-hidden="true">×</span></Button></PrimitiveDialog.Close>
        </div>
        <div role="region" aria-label={`${title} content`} className="min-h-0 overflow-auto p-6 pt-5">{children}</div>
      </PrimitiveDialog.Content>
    </PrimitiveDialog.Portal>
  </PrimitiveDialog.Root>;
});

export interface FormFieldControlProps { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }
export interface FormFieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (props: FormFieldControlProps) => ReactNode;
}
export function FormField({ id, label, hint, error, children }: FormFieldProps) {
  const description = [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined].filter(Boolean).join(" ");
  return <div className="min-w-0 space-y-2">
    <Label htmlFor={id}>{label}</Label>
    {children({ id, "aria-describedby": description || undefined, "aria-invalid": Boolean(error) || undefined })}
    {hint && <p id={`${id}-hint`} className="text-sm text-subtle">{hint}</p>}
    {error && <p id={`${id}-error`} className="text-sm text-danger">{error}</p>}
  </div>;
}

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: string;
  description?: string;
  actions?: ReactNode;
}
export const Panel = forwardRef<HTMLElement, PanelProps>(function Panel({ title, description, actions, className, children, ...props }, ref) {
  const titleId = useId();
  const labelledBy = props["aria-labelledby"] ?? (props["aria-label"] ? undefined : titleId);
  return <section {...props} ref={ref} aria-labelledby={labelledBy} className={classes("min-w-0 space-y-3 rounded-[var(--pane-radius)] border border-border bg-surface p-3 text-foreground", className)}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 id={titleId} className="text-sm font-semibold">{title}</h2>{description && <p className="mt-1 text-sm text-subtle">{description}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>
    {children}
  </section>;
});

export interface TableProps extends TableHTMLAttributes<HTMLTableElement> { caption: string; regionRef?: Ref<HTMLDivElement>; regionLabel?: string; regionClassName?: string; onRegionScroll?: UIEventHandler<HTMLDivElement> }
export const Table = forwardRef<HTMLTableElement, TableProps>(function Table({ caption, className, children, regionRef, regionLabel, regionClassName, onRegionScroll, ...props }, ref) {
  return <div ref={regionRef} onScroll={onRegionScroll} role="region" aria-label={regionLabel ?? caption} tabIndex={0} className={classes("relative min-w-0 max-w-full max-h-[60dvh] overscroll-contain overflow-auto rounded-[var(--control-radius)] border border-border outline-none focus-visible:ring-2 focus-visible:ring-focus", regionClassName)}>
    <table {...props} ref={ref} className={classes("w-full border-collapse text-left text-sm text-foreground [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_th]:border-b [&_th]:border-border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_td]:border-b [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5 [&_tbody_tr:last-child_td]:border-b-0", className)}><caption className="sr-only">{caption}</caption>{children}</table>
  </div>;
});

export interface DisclosureProps extends Omit<ComponentPropsWithoutRef<"details">, "children"> {
  summary: ReactNode;
  summaryClassName?: string;
  children: ReactNode;
}
/** Keep native disclosure keyboard, form and toggle behavior. Features own its content. */
export const Disclosure = forwardRef<HTMLDetailsElement, DisclosureProps>(function Disclosure({ summary, summaryClassName, className, children, ...props }, ref) {
  return <details {...props} ref={ref} className={classes("min-w-0 text-sm text-foreground", className)}>
    <summary className={classes("cursor-pointer rounded font-medium outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-background", summaryClassName)}>{summary}</summary>
    {children}
  </details>;
});

type Tone = "neutral" | "success" | "warning" | "danger";
const tones: Record<Tone, string> = { neutral: "bg-muted text-subtle", success: "bg-success-soft text-success", warning: "bg-warning-soft text-warning", danger: "bg-danger-soft text-danger" };
export function StatusBadge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={classes("inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium", tones[tone])}><span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{children}</span>;
}
export function Notice({ tone = "neutral", title, children, action }: { tone?: Tone; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div role={tone === "danger" ? "alert" : "status"} className={classes("rounded-[var(--pane-radius)] border border-border p-3 text-sm", tones[tone])}>
    <p className="font-medium">{title}</p>{children && <div className="mt-1">{children}</div>}{action && <div className="mt-3">{action}</div>}
  </div>;
}
export function Spinner({ label = "Loading" }: { label?: string }) {
  return <span role="status" className="inline-flex items-center gap-2 text-sm text-subtle"><span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />{label}</span>;
}
function Chevron({ up = false }: { up?: boolean }) {
  return <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className={up ? "rotate-180" : undefined}><path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
