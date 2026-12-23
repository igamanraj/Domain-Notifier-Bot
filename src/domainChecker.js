const IANA_RDAP_URL = "https://data.iana.org/rdap/dns.json";
const BOOTSTRAP_TTL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const VARIANT_TLDS = ["com", "dev", "io", "net", "org", "app"];

let rdapBootstrap = null;
let rdapBootstrapLoadedAt = 0;

function fetchWithTimeout(url, options = {}) {
  const signal =
    typeof AbortSignal !== "undefined" &&
    typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      : undefined;

  return fetch(url, {
    ...options,
    ...(signal ? { signal } : {}),
  });
}

async function loadRdapBootstrap() {
  const now = Date.now();

  if (rdapBootstrap && now - rdapBootstrapLoadedAt < BOOTSTRAP_TTL_MS) {
    return rdapBootstrap;
  }

  const response = await fetchWithTimeout(IANA_RDAP_URL, {
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    if (rdapBootstrap) {
      return rdapBootstrap;
    }

    throw new Error(
      `Failed to load IANA RDAP bootstrap: HTTP ${response.status}`,
    );
  }

  rdapBootstrap = await response.json();
  rdapBootstrapLoadedAt = now;

  return rdapBootstrap;
}

async function getRdapServer(domain) {
  const bootstrap = await loadRdapBootstrap();
  const tld = domain.split(".").pop().toLowerCase();

  for (const service of bootstrap.services || []) {
    const tlds = service[0] || [];
    const servers = service[1] || [];

    if (tlds.includes(tld) && servers[0]) {
      const server = servers[0];
      return server.endsWith("/") ? server : `${server}/`;
    }
  }

  return null;
}

function extractVcardField(entity, fieldName) {
  const entries = entity?.vcardArray?.[1];

  if (!Array.isArray(entries)) {
    return null;
  }

  for (const entry of entries) {
    if (Array.isArray(entry) && entry[0] === fieldName && entry[3]) {
      return typeof entry[3] === "string" ? entry[3].trim() : null;
    }
  }

  return null;
}

function extractRegistrar(data) {
  const entities = data?.entities;

  if (!Array.isArray(entities)) {
    return null;
  }

  for (const entity of entities) {
    if (Array.isArray(entity?.roles) && entity.roles.includes("registrar")) {
      return (
        extractVcardField(entity, "fn") ||
        extractVcardField(entity, "org") ||
        entity.handle ||
        null
      );
    }
  }

  return null;
}

function extractEventDate(data, eventAction) {
  const events = data?.events;

  if (!Array.isArray(events)) {
    return null;
  }

  const target = eventAction.toLowerCase();

  for (const event of events) {
    if (
      typeof event?.eventAction === "string" &&
      event.eventAction.toLowerCase() === target &&
      typeof event.eventDate === "string"
    ) {
      return event.eventDate;
    }
  }

  return null;
}

export function parseRdapDetails(data) {
  if (!data || typeof data !== "object") {
    return {
      registrar: null,
      registeredAt: null,
      expiresAt: null,
      rdapStatus: [],
    };
  }

  const rdapStatus = Array.isArray(data.status)
    ? [
        ...new Set(
          data.status
            .filter((item) => typeof item === "string" && item.trim())
            .map((item) => item.trim()),
        ),
      ]
    : [];

  return {
    registrar: extractRegistrar(data),
    registeredAt: extractEventDate(data, "registration"),
    expiresAt: extractEventDate(data, "expiration"),
    rdapStatus,
  };
}

export async function checkDomain(domain) {
  try {
    const rdapServer = await getRdapServer(domain);

    if (!rdapServer) {
      return {
        domain,
        available: null,
        status: "unknown",
        error: `No RDAP server found for .${domain.split(".").pop()}`,
      };
    }

    const response = await fetchWithTimeout(
      `${rdapServer}domain/${encodeURIComponent(domain)}`,
      {
        headers: {
          Accept: "application/rdap+json, application/json",
        },
      },
    );

    if (response.status === 404) {
      return {
        domain,
        available: true,
        status: "available",
        registrar: null,
        registeredAt: null,
        expiresAt: null,
        rdapStatus: [],
      };
    }

    if (response.ok) {
      let details = {
        registrar: null,
        registeredAt: null,
        expiresAt: null,
        rdapStatus: [],
      };

      try {
        const data = await response.json();
        details = parseRdapDetails(data);
      } catch {
        // Keep status as registered even if RDAP body is missing or malformed
      }

      return {
        domain,
        available: false,
        status: "registered",
        ...details,
      };
    }

    return {
      domain,
      available: null,
      status: "unknown",
      error: `RDAP returned HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      domain,
      available: null,
      status: "error",
      error: error.message,
    };
  }
}

export function getVariantDomains(domain) {
  const parts = domain.split(".");

  if (parts.length !== 2) {
    return [];
  }

  const [name, currentTld] = parts;

  return VARIANT_TLDS.filter((tld) => tld !== currentTld).map(
    (tld) => `${name}.${tld}`,
  );
}

export async function checkDomainVariants(domain) {
  const variants = getVariantDomains(domain);

  if (variants.length === 0) {
    return [];
  }

  return Promise.all(variants.map((variant) => checkDomain(variant)));
}

export function resetRdapBootstrapCache() {
  rdapBootstrap = null;
  rdapBootstrapLoadedAt = 0;
}
