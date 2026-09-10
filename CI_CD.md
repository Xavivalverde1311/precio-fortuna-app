# Verificacion y releases de Precio Fortuna

`.github/workflows/deploy.yml` conserva el nombre historico, pero es solo un
workflow de verificacion. Usa Node/npm fijados, acciones por SHA y ejecuta tests,
comprobacion de sintaxis y auditoria de dependencias.

Se ha retirado el despliegue automatico a produccion y todo uso de SSH/SCP,
usuario root o secretos VPS desde este workflow. La futura publicacion sera una
promocion coordinada de ERP, Oro y Precios con matriz de compatibilidad y prueba
multi-host HTTPS previa.
