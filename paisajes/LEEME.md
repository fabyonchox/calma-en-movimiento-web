# Fotos 360° de Respira 360

Respira 360 busca aquí una foto por paisaje. Si una foto no está, el juego usa un paisaje pintado por él mismo.

| Archivo | Paisaje |
| --- | --- |
| `amanecer.jpg` | Lago al amanecer (Poly Haven «Lakeside Sunrise», CC0) — incluida |
| `nubes.jpg` | Playa con cielo de nubes (Poly Haven «Umhlanga Sunrise», CC0) — incluida |
| `atardecer.jpg` | Lago en una tarde despejada (Poly Haven «Lakeside», CC0) — incluida |
| `noche.jpg` | Lago de noche con estrellas (Poly Haven «Lakeside Night», CC0, oscurecida) — incluida |
| `playa.jpg` | Playa y bahía (Poly Haven «Secluded Beach», CC0) — incluida |
| `cascada.jpg` | Río en el bosque (Poly Haven «Lauter Waterfall», CC0) — incluida |
| `pradera.jpg` | Pradera (Poly Haven «Meadow 2», CC0) — incluida |
| `bosque.jpg` | Bosque con musgo (Poly Haven «Mossy Forest», CC0) — incluida |

Requisitos:

- Foto **equirectangular** (proporción 2:1, por ejemplo 4096 × 2048), en JPG.
- **Licencia libre CC0**, por ejemplo de [Poly Haven](https://polyhaven.com/license) (descarga «Tonemapped JPG»). No usar fotos con derechos de autor.
- Sin personas ni textos, y con la cámara quieta (es una foto, así que no hay movimiento de cámara).
- Peso recomendado: menos de 4 MB por foto, para que cargue rápido en el Quest.

Si lo más bonito de la foto no queda al frente, se ajusta el giro en `YAW` dentro de `paisaje360.js`.

Los ocho paisajes son fotos 360° completas (con agua o suelo reales). El juego ya no dibuja mar, islas ni estrellas encima.
Las fotos de las luces altas (sol) de playa, pradera, amanecer, nubes y atardecer se suavizaron un poco para que no deslumbren.
