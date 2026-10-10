import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Checkbox, Dialog, FormField, Input, Label, MultiChoice, Notice, Panel, RadioGroup, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@airline/ui";

const meta = { title: "Controls/Workflows", parameters: { layout: "centered" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function ThemeControl({ initialTheme = "light" }: { initialTheme?: "light" | "dark" }) {
  const [theme, setTheme] = useState(initialTheme);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  return <Button variant="ghost" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>Use {theme === "light" ? "dark" : "light"} theme</Button>;
}

function FormExample({ initialTheme = "light" }: { initialTheme?: "light" | "dark" }) {
  const remarks = useRef<HTMLTextAreaElement>(null);
  const reviewed = useRef<HTMLButtonElement>(null);
  const [invalid, setInvalid] = useState(false);
  const [submitted, setSubmitted] = useState<string>();
  return <main className="w-[min(90vw,44rem)] min-w-0 space-y-4 text-foreground">
    <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-base font-semibold">Shared workflow controls</h1><ThemeControl initialTheme={initialTheme} /></div>
    <Panel title="Synthetic review" description="Native form values stay separate from any airline operation.">
      <form className="space-y-4" onReset={() => { setSubmitted(undefined); setInvalid(false); }} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setSubmitted(JSON.stringify({ username: data.get("username"), workspace: data.get("workspace"), remarks: data.get("remarks"), reviewed: data.get("reviewed"), density: data.get("density"), desks: data.getAll("desks") }));
      }}>
        <FormField id="workflow-username" label="Username">{props => <Input {...props} name="username" defaultValue="airport.reader" />}</FormField>
        <FormField id="workflow-workspace" label="Workspace">{props => <Select {...props} name="workspace" aria-label="Workspace" defaultValue="demo" options={[{ value: "demo", label: "Demo workspace" }, { value: "training", label: "Training workspace" }, { value: "connected", label: "Connected workspace", disabled: true }]} />}</FormField>
        <FormField id="workflow-remarks" label="Remarks" hint="Only synthetic notes are submitted." error={invalid ? "Enter a review note." : undefined}>{props => <Textarea {...props} ref={remarks} name="remarks" required defaultValue="" rows={3} />}</FormField>
        <div className="flex min-h-8 items-center gap-2"><Checkbox ref={reviewed} id="workflow-reviewed" name="reviewed" value="yes" /><Label htmlFor="workflow-reviewed">Reviewed note</Label></div>
        <RadioGroup label="View density" name="density" defaultValue="comfortable" options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }, { value: "unavailable", label: "Unavailable density", disabled: true }]} />
        <MultiChoice label="Notify desks" name="desks" defaultValue={["passenger"]} options={[{ value: "passenger", label: "Passenger desk" }, { value: "gate", label: "Gate desk" }, { value: "unavailable", label: "Unavailable desk", disabled: true }]} />
        <div className="flex flex-wrap gap-2"><Button type="submit">Submit sample</Button><Button type="reset" variant="secondary">Reset sample</Button><Button variant="ghost" onClick={() => remarks.current?.focus()}>Focus remarks</Button><Button variant="ghost" onClick={() => reviewed.current?.focus()}>Focus reviewed note</Button><Button variant="ghost" onClick={() => setInvalid(true)}>Show invalid state</Button></div>
        {submitted && <output aria-label="Submitted form" className="block break-all rounded-md bg-muted p-3 text-sm">{submitted}</output>}
      </form>
    </Panel>
    <Panel title="Worklist tasks">
      <div className="flex min-h-8 items-center gap-2"><Checkbox id="workflow-mixed" defaultChecked="indeterminate" /><Label htmlFor="workflow-mixed">Select visible rows</Label></div>
      <Tabs defaultValue="overview"><TabsList aria-label="Worklist task"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="history">History</TabsTrigger><TabsTrigger value="unavailable" disabled>Unavailable task</TabsTrigger></TabsList>
        <TabsContent value="overview"><Table caption="Synthetic worklist" className="min-w-[44rem]"><thead><tr><th scope="col">Reference</th><th scope="col">Description</th><th scope="col">Status</th><th scope="col">Desk</th></tr></thead><tbody>{Array.from({ length: 6 }, (_, index) => <tr key={index}><th scope="row">Sample {index + 1}</th><td>Review a synthetic note</td><td>Available</td><td>North desk</td></tr>)}</tbody></Table></TabsContent>
        <TabsContent value="history"><p className="text-sm">No airline effect is produced.</p></TabsContent>
      </Tabs>
    </Panel>
  </main>;
}

function AsyncExample() {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const release = useRef<(() => void) | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLInputElement>(null);
  async function save() {
    setPending(true);
    await new Promise<void>(resolve => { release.current = resolve; });
    setPending(false);
    setSaved(true);
    setOpen(false);
    release.current = null;
  }
  return <main className="w-[min(90vw,32rem)] space-y-4 rounded-xl border border-border bg-surface p-4 text-foreground">
    <h1 className="text-base font-semibold">Asynchronous focus example</h1>
    <ThemeControl />
    <p className="text-sm text-subtle">The catalog holds a sample save until you complete it. No request leaves this document.</p>
    <Button ref={trigger} onClick={() => setOpen(true)}>Open async review</Button>
    <Dialog open={open} onOpenChange={setOpen} title="Async review" description="Review a synthetic note and complete the held sample save." onOpenAutoFocus={event => { event.preventDefault(); note.current?.focus(); }} onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (!pending) void save(); }}>
        <Label htmlFor="async-note">Review note</Label><Input ref={note} id="async-note" defaultValue="Use the north desk" />
        <Button type="submit" loading={pending}>Save sample</Button>
        {pending && <><Notice title="Sample save held" /><Button variant="secondary" onClick={() => release.current?.()}>Complete sample save</Button></>}
      </form>
      <div className="mt-4 space-y-3 text-sm text-subtle">{Array.from({ length: 8 }, (_, index) => <p key={index}>Synthetic review detail {index + 1}. A short window keeps the close control outside this scrolling content.</p>)}</div>
    </Dialog>
    {!open && pending && <Button variant="secondary" onClick={() => release.current?.()}>Complete sample save</Button>}
    {saved && <Notice tone="success" title="Sample saved once" />}
  </main>;
}
export const Form: Story = { render: () => <FormExample /> };
export const DarkForm: Story = { globals: { theme: "dark" }, render: () => <FormExample initialTheme="dark" /> };
export const AsyncFocus: Story = { render: () => <AsyncExample /> };

function ScrollExample() {
  const region = useRef<HTMLDivElement>(null), saved = useRef({ top: 0, left: 0 });
  const [visible, setVisible] = useState(true);
  useLayoutEffect(() => { if (region.current) { region.current.scrollTop = saved.current.top; region.current.scrollLeft = saved.current.left; } }, [visible]);
  return <main className="w-[min(90vw,32rem)] space-y-4 text-foreground"><ThemeControl /><Panel title="Retained worklist scroll" description="The caller retains view intent through the public table region."><Button onClick={() => setVisible(!visible)}>{visible ? "Leave worklist" : "Return to worklist"}</Button>{visible && <Table caption="Retained synthetic worklist" regionRef={region} regionClassName="max-h-40" className="min-w-[48rem]" onRegionScroll={event => { saved.current = { top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft }; }}><thead><tr><th>Reference</th><th>Description</th><th>Desk</th></tr></thead><tbody>{Array.from({ length: 20 }, (_, index) => <tr key={index}><th scope="row">Sample {index + 1}</th><td>Synthetic worklist record</td><td>North desk</td></tr>)}</tbody></Table>}</Panel></main>;
}
export const ScrollRestoration: Story = { render: () => <ScrollExample /> };

export const PanelNames: Story = { render: () => <main className="w-[min(90vw,32rem)] space-y-4 text-foreground">
  <h1 className="text-base font-semibold">Panel accessible names</h1>
  <Panel title="Heading named panel"><p>Uses the visible heading as its name.</p></Panel>
  <Panel title="Visible panel heading" aria-label="Explicit panel name"><p>Keeps the caller's name separate from its heading.</p></Panel>
  <p id="catalog-panel-linked-name">Linked panel name</p>
  <Panel title="Visible linked panel heading" aria-labelledby="catalog-panel-linked-name"><p>Uses the caller's label reference.</p></Panel>
  <p id="catalog-panel-preferred-name">Preferred linked panel name</p>
  <Panel title="Visible dual named panel heading" aria-label="Fallback panel name" aria-labelledby="catalog-panel-preferred-name"><p>The caller's label reference takes precedence.</p></Panel>
</main> };
