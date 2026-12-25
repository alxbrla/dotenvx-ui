import type { RequestHandler } from "express";

export const LOOPBACK_ADDRESS = "127.0.0.1";

export const rejectForeignRequests: RequestHandler = (req, res, next) => {
  const { host, origin } = req.headers;
  const localHosts = [LOOPBACK_ADDRESS, "localhost"].map(
    (name) => `${name}:${req.socket.localPort}`,
  );
  const isLocalHost = host !== undefined && localHosts.includes(host);
  const isLocalOrigin =
    origin === undefined ||
    localHosts.some((localHost) => origin === `http://${localHost}`);

  if (!isLocalHost || !isLocalOrigin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
};
