-- El nombre no es identidad (dos pacientes pueden llamarse igual): la identidad es el DNI
-- (users_dni_unique) y, para quien lo tiene, el email. Con la importación de pacientes los
-- homónimos son frecuentes y esta restricción impedía crearles la cuenta.
-- Ningún código busca usuarios por nombre para loguear (se entra con DNI o email).
DROP INDEX IF EXISTS users_name_unique;
