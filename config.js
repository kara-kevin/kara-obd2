// Kara · OBD2 — config
// Supabase: mismo proyecto LAAPSA (pausado desde 2026-11-20; la sincronización
// es opcional y nunca bloquea la app: si no responde, todo queda local y
// se reintenta con el botón "Sincronizar").
// La clave anon / publishable es pública por diseño; NUNCA poner aquí la
// service_role / secret key.
window.OBD2_CONFIG = {
  SUPABASE_URL: "https://kvevtuyigwacndqfuiyo.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_ZzQ6tfn87nKO9vgNKYY4bQ_0zz0QkY8",
  // Vehículos de Kevin. El protocolo lo detecta solo el adaptador (ATSP0);
  // esto solo etiqueta las sesiones.
  VEHICLES: [
    { id: "ram2500", label: "Ram 2500 · 4.7 V8 (J1850 VPW)" },
    { id: "saveiro2020", label: "Saveiro Robust 2020 (CAN)" },
    { id: "otro", label: "Otro vehículo" }
  ],
  STORAGE_KEY: "obd2.sessions.v1",
  VEHICLE_KEY: "obd2.vehicle.v1"
};
