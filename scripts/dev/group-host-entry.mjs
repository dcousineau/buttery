// Entry point for the local `group-host` container (docker-compose.yml).
//
// The host has to reach the dev PDS and PLC at the SAME urls everything else
// uses (`http://localhost:2583` / `:2582`): DID documents name the PDS that
// way, and the host follows them. Inside a container `localhost` is the
// container, so this forwards those two ports to the machine running docker,
// then starts the host. Works the same on Linux and Docker Desktop, with no
// host networking.
import { spawn } from "node:child_process";
import net from "node:net";

const target = process.env.FORWARD_TO ?? "host.docker.internal";
const ports = (process.env.FORWARD_PORTS ?? "2582,2583").split(",").map(Number);

for (const port of ports) {
  net
    .createServer((inbound) => {
      const outbound = net.connect(port, target);
      inbound.pipe(outbound).pipe(inbound);
      const drop = () => {
        inbound.destroy();
        outbound.destroy();
      };
      inbound.on("error", drop);
      outbound.on("error", drop);
    })
    .listen(port, "127.0.0.1");
}

const host = spawn("group-host", [], { stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => host.kill(signal));
host.on("exit", (code) => process.exit(code ?? 0));
