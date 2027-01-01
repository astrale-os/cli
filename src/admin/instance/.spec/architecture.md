# CLI Admin Instance adapter

`list` calls the static `Instance.list`: the Instances the caller owns or reaches through its
directory memberships, in every Fleet, each naming its Fleet. A selected Fleet narrows it to that
Fleet's entries. By default it excludes terminal tombstones, while `includeRetired` asks the same
Method for caller-visible deleted Instances. Creation, selection and domain resolution work on this
list only. `inventory` serves `instance list`: for the administrators of the selected Fleet it adds
that Fleet's whole inventory, read directly in the graph under the Fleet's Policies, and keeps the
caller's own entries. Every returned Method summary is decoded locally before it reaches a command;
connection itself performs no schema discovery or introspection.

Creation invokes `Organization.createInstance` on the Organization and the place `Organization.mine`
answers: who may create, where and how many is Admin's decision, and this adapter refuses only what
is ambiguous (several Organizations, several places). A Fleet named by the caller invokes
`Fleet.createInstance` there instead; so does resuming an Instance whose creation went through its
Fleet, since a receipt replays only through the Method that made it. Status and deletion first resolve a
caller-visible Instance through the ordinary inventory and then invoke that exact Instance receiver.
An explicit Node Path may still be resolved through one exact caller-authorized graph lookup. The
adapter creates internal operation IDs but preserves the existing CLI projection and
selection-required experience.

`astrale instance invite` invites through the target Instance's own Shell (`Invitation.send`).
This adapter's invitation creation, which invokes the exact resolved Instance's deprecated
`Instance.inviteUser`, is only its fallback for an Instance whose Shell is too old for that path; it
grants member access only. Invitation status invokes the
exact retained Invitation receiver and returns its recorded lifecycle without provider refresh,
reconciliation, mutation, or operation identity. A sender or Fleet administrator can observe it;
the claimed user can observe it after acceptance. Diagnostic reconciliation remains a separate,
explicit recovery operation. Every Invitation result must remain scoped to one member invitation
for one managed Instance.

Retirement is not a parallel classification or API. The terminal `deleted` state in the ordinary
Instance summary is authoritative, and the optional retained issuer is evidence for authorized
operator composition. The adapter never infers retirement from reachability or a missing result.
