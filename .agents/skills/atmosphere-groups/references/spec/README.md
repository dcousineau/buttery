# Atmosphere Groups

> **Status: beta.** The spec may still change. We'll try to avoid backwards-incompatible changes but don't promise to; any such change is at the discretion of the working group and implementers. Atmosphere Groups builds on [atproto spaces](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data), which is also in beta.

Atmosphere Groups is a specification for groups whose identity, presence, and data carry across multiple applications and modalities. Groups may also have a web presence of their own.

Because an Atmosphere group spans applications, those applications need a shared understanding of what a group is and how to interact with it. The Atmosphere Groups spec defines that shared understanding as a suite of lexicons under the `org.atgrp` namespace, describing space types, record types, and methods.

The spec builds on [atproto spaces](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data). The underlying protocol deliberately does not define application semantics. This spec adds the concepts needed to model groups, including membership, roles, group presence, and moderation.

The spec focuses on three areas:

- membership, roles, and access
- presence and discoverability
- moderation

## Design Posture

The specification defines the **interface between the group and the application**. In the same way that the atproto spaces protocol avoids describing application semantics, the group spec should avoid describing both group governance and application semantics. This is not to underrate their importance; if anything, it is to acknowledge just how important they are. By keeping them out of the spec, we leave those choices to group stewards.

The specification should be as **minimal as possible**. Specs like this are hard to change once adopted. Keeping it small, while still covering what groups actually need, leaves the most room for experimentation and growth and lets it fit many different kinds of groups.

The specification should **target the 90% case.** Every group is different, and some have bespoke or idiosyncratic needs. Accommodating all of those needs would make the spec more complex for every implementer. Targeting the 90% case means *most* groups can be modeled directly on Atmosphere Groups. If a group needs something more complicated, it can implement that however it likes and project its backend state onto the specified lexicons.

## Read the spec

See [spec.md](spec.md) for the protocol model and the spaces, records, actions, and methods it defines.

The [Lexicon schemas](lexicons/org/atgrp/) define the corresponding wire formats, including space declarations, records, and XRPC methods.

## Governance

This spec was developed by the ecosystem through an informal working group organized on the [Atmosphere Community forum](https://discourse.atmosphere.community/c/wg/community-standards-wg/46). The domains (`atmospheregroups.org` and `atgrp.org`) are owned and operated by the [Atmosphere Co-op](https://atmosphere.coop/). This repository and the repository that holds the published Lexicons are currently operated by [Bluesky PBC](https://bsky.social/). The plan is to fully move governance of the specification to an [Atmosphere Co-op Circle](https://atmosphere.coop/updates/bootstrapping-self-governance).

## License

The spec text (this README and [spec.md](spec.md)) is licensed under [CC BY 4.0](LICENSE-CC-BY-4.0.txt). The Lexicon schemas, examples, and scripts are licensed under [MIT](LICENSE-MIT.txt). See [LICENSE.txt](LICENSE.txt) for details.
