# Fixed workstation names and portable NOMAD profiles

The Radix platform is now the main app. Use the [current platform guide](ui-platform-client-naming.md)
for entry and navigation. This guide retains earlier workflow details and
compatibility API examples. The [archive guide](../../legacy/README.md) owns
explicit comparison commands.

Client names identify logical profiles in this lab. They help agents recognize
a desk and diagnose original work. A profile does not attest physical hardware
or grant operational access. Unregistered browsers retain the existing demo.

## The two formats

Both formats contain exactly 14 uppercase ASCII letters or digits.

| Fixed field | Width | Example |
| --- | --- | --- |
| Assigned airport station | 3 | JFK |
| Registered terminal alias | 3 | T04 |
| Registered location alias | 5 | B12XX |
| Service position | 3 | P01 |

Together these fields produce `JFKT04B12XXP01`. The code belongs to a service
position. A flight moving gates does not move that position or its equipment.
Explicit reassignment selects another registered position for a fixed profile.
It changes the displayed position code while preserving the profile ID and the
previous position's reservation and history.

Portable profiles use `NOMAD` plus nine Crockford Base32 characters, such as
`NOMAD7K3M9X2Q4`. The suffix alphabet is
`0123456789ABCDEFGHJKMNPQRSTVWXYZ`. The prefix still contains O. A suffix can
contain only letters or only digits. The server generates a code once, checks
uniqueness atomically, and retries conflicts within a bounded allocation.
Retired names remain reserved. Moving a portable profile never regenerates it.

## Location aliases

Keep actual terminal, gate, and counter labels separate from aliases. Terminal
aliases are unique within a tenant and station. Gate and Lobby location aliases
share a namespace within a tenant, station, and terminal. Different terminals
can each contain a gate called B12.

Terminal aliases use T followed by two uppercase ASCII letters or digits.
Location aliases use five uppercase ASCII letters or digits.

X-padding proposes short location aliases. B12 can propose B12XX. B12X and B12XX
can propose the same result, so the registry requires explicit conflict
resolution. Never remove X characters to decode a gate. Never truncate a long
label or discard punctuation. Distinct labels 4 and 04 need distinct terminal
mappings. The compact format is a product convention, not an IATA workstation
naming standard.

Positions are P01 through P99. P00 and P100 are rejected. Overflow requires a
future format decision rather than an automatic width change.

The lab currently uses its configured synthetic airport catalogue: JFK, BOS,
ORD, and ATL. It does not provide a worldwide location directory. Add validated
airport configuration before provisioning an additional station.

## Set up a client

Open **Client setup** from the employee context strip, or open **Workspaces →
Client names** for the selected workspace.

For a portable client, choose **Register portable profile**, then select that
profile and its authorized station and choose **Associate profile**. A friendly
label is optional. Change the station through an explicit association update;
the NOMAD code stays the same.

For a fixed client, a tenant administrator first registers a service position.
Enter the actual terminal and location labels, their explicit aliases, and the
position number. Register a fixed profile for that position. An authorized
employee can then associate the browser with that profile.

Use **Save client profile** to change a friendly label. Tenant administrators can
also select another registered service position for a fixed profile. Check the
displayed code and actual location after saving. A conflict requires refreshing
the current context and reviewing the draft; a refresh preserves unsaved input.
Choose **Discard draft and use saved profile** to restart from the current saved
version before making a fresh edit.

If a reply is lost, use **Recover original naming request**. This recovers the
original allocation or save rather than creating a replacement profile. Use
**Forget this browser association** to remove the association while retaining the
profile, code reservation, and admitted history. It also allows an inaccessible
old browser hint to be cleared after signout.

## Access and client lifetime

Tenant administrators provision fixed positions and fixed profiles. Workspace
administration alone does not grant tenant-wide naming administration. Airport
agents register or associate permitted portable profiles within their existing
scope. Visitors can use only their own isolated demo profiles. Observers cannot
register or modify operating profiles in their observed workspace. A visitor's
own private demo capability remains separate from an observed shared run.

The browser retains a stable logical browser reference. A server-held binding
selects its current authorized association. Delayed association or forget replies
cannot replace that reference with an older profile. Every lookup and operation
rechecks current authorization. Refresh, run reset, and service restart
retain durable names. Signout removes operational and scanner authority. A later
login must revalidate association under the new session's access.

Clearing site data, including cookies, also removes the browser reference.
Clearing only a local display hint does not detach its durable association.

Show the current airport and work location separately from a NOMAD code.
Authorized station changes do not confer additional grants or prove physical
presence. Two tabs can share a name while retaining separate flight selections,
operating contexts, pending drafts, and reader ownership.

## Original work and recovery

Fresh named submissions capture their association context outside the existing
v1 request body. A profile, position, or assignment replacement fences older
fresh submissions. Friendly-label edits alone do not change command authority.

Admitted work retains its original code, label, profile, actor, target, and source
destinations. Retry and recovery use the original request and receipt. Names
never redirect a reader or retarget pending work. Retirement stops new input
under that profile while preserving authorized recovery of original work.

Old unnamed records remain valid and unnamed. Original receipt bytes and v1
workstation IDs retain their existing meaning. New attribution is separate
evidence, available only through permitted diagnostics, history, and export.
Exports omit private association and authentication material.

Managed hardware enrollment, OS hostnames, cross-browser physical matching,
offline boarding, and certified airport peripheral integration remain future
work. See the [specification](../specifications/workstation-and-mobile-naming.md)
and [accepted naming decision](../adr/0010-fixed-width-client-names.md).
