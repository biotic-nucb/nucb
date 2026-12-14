# ADR 0001: Modular monolith

NucleusB is one deployable Fastify application with independent document, identity, and system modules. Each module owns its routes and persistence operations. Modules may depend on shared interfaces, never another module's database implementation.
