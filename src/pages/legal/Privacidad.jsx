// Texto legal de Aprender-Aleman.de (aprender-aleman.de/privacidad), que cubre también
// schule.aprender-aleman.de. Generado a partir de esa página: si allí cambia,
// hay que volver a generarlo.
import React from 'react'
import LegalShell, { Section, Container } from './LegalShell'
import { legal, formatEffectiveDateEs } from '../../data/legal'

const VERSION = { id: 'privacidad-es-v2.0', effectiveDate: '2026-09-01' }

export default function Privacidad() {
  const l = legal;
  return (
    <LegalShell title="Política de privacidad" source="https://aprender-aleman.de/privacidad">
      <Section tone="navy">
        <Container>
          <div className="mx-auto max-w-3xl text-center">
            <span className="text-xs font-bold uppercase tracking-widest text-orange-400">Legal</span>
            <h1 className="mt-5 text-4xl font-bold tracking-tight text-white md:text-[56px]">
              Política de privacidad
            </h1>
            <p className="mt-4 text-sm text-white/65">
              Vigente desde: {formatEffectiveDateEs(VERSION.effectiveDate)}
            </p>
          </div>
        </Container>
      </Section>

      <Section tone="muted">
        <Container>
          <article
            className="mx-auto max-w-3xl text-gray-700 dark:text-gray-300"
          >
            <p className="text-base leading-relaxed">
              Esta política se aplica a los sitios aprender-aleman.de,
              b2c.aprender-aleman.de, schule.aprender-aleman.de y
              hans.aprender-aleman.de, así como a nuestra comunicación por
              WhatsApp y email. Las versiones en español y alemán tienen el
              mismo contenido.
            </p>

            <Block title="1. Responsable del tratamiento">
              <p>
                {l.companyName}, {l.street}, {l.postalCity}, Estados Unidos de
                América. Contacto:{" "}
                <a
                  href={legal.contactUrl}
                  className="text-gray-900 dark:text-white underline"
                >
                  nuestro formulario de contacto
                </a>
                . Representada por {l.representedBy} ({l.representedByRole}).
              </p>
            </Block>

            <Block title="2. Principios generales">
              <p>
                Tratamos datos personales únicamente en la medida necesaria
                para ofrecer un sitio web funcional, prestar nuestros servicios
                de enseñanza y comunicarnos contigo. Bases jurídicas según el
                Reglamento (UE) 2016/679 (RGPD): consentimiento (art. 6.1.a),
                ejecución de contrato y medidas precontractuales (art. 6.1.b),
                obligaciones legales (art. 6.1.c) e interés legítimo (art.
                6.1.f). Los datos se conservan mientras exista la finalidad o
                una obligación legal de conservación, y después se borran o
                anonimizan.
              </p>
            </Block>

            <Block title="3. Infraestructura y encargados del tratamiento">
              <p>
                Utilizamos los siguientes proveedores, que tratan datos
                exclusivamente por encargo nuestro y bajo contrato conforme al
                art. 28 RGPD:
              </p>
              <ul className="ml-6 mt-3 list-disc space-y-1">
                <li>
                  Vercel Inc. (EE. UU.) — alojamiento de la web pública y de
                  las plataformas b2c.aprender-aleman.de,
                  schule.aprender-aleman.de y hans.aprender-aleman.de.
                </li>
                <li>
                  Supabase Inc. (EE. UU.) — base de datos, autenticación y
                  almacenamiento de la plataforma de alumnos y del sistema de
                  gestión (CRM).
                </li>
                <li>
                  Hetzner Online GmbH (Alemania) — servidores propios para el
                  aula virtual, el sistema de mensajería y la base de datos de
                  SCHULE.
                </li>
                <li>
                  Cloudflare Inc. (EE. UU.) — almacenamiento de grabaciones de
                  clases (R2) y servicios de red.
                </li>
                <li>
                  LiveKit Inc. (EE. UU.) — tecnología del aula virtual
                  (videoconferencia), operada en nuestros propios servidores.
                </li>
                <li>Neon Inc. (EE. UU.) — base de datos de la plataforma Hans.</li>
                <li>
                  Google Ireland Ltd. (Irlanda) — correo electrónico
                  corporativo (Google Workspace / Gmail).
                </li>
              </ul>
              <p className="mt-3">
                Los registros de acceso (dirección IP, fecha y hora, navegador,
                sistema operativo, página de origen, páginas visitadas) se
                almacenan por motivos de seguridad y estabilidad técnica (art.
                6.1.f RGPD) y se eliminan tras un máximo de 14 días.
              </p>
            </Block>

            <Block title="4. Cookies y consentimiento">
              <p>
                Distinguimos entre cookies técnicamente necesarias (idioma,
                sesión de acceso, preferencias de consentimiento) y cookies o
                tecnologías de terceros que requieren tu consentimiento previo.
                Estas últimas se activan únicamente después de que lo aceptes
                en nuestro banner de consentimiento (art. 6.1.a RGPD; § 25
                TDDDG en Alemania). Puedes modificar o retirar tu consentimiento
                en cualquier momento desde el enlace «Configuración de cookies»
                en el pie de página.
              </p>
            </Block>

            <Block title="5. Publicidad y medición de conversiones">
              <SubBlock title="5.1 Meta (Facebook e Instagram)">
                <p>
                  Con tu consentimiento utilizamos el Meta Pixel y la API de
                  Conversiones de Meta Platforms Ireland Ltd. (Irlanda) para
                  medir la eficacia de nuestros anuncios y mostrar anuncios
                  relevantes. Se transmiten datos de uso del sitio, un
                  identificador de evento y, en su caso, datos de contacto en
                  forma cifrada (hash). Meta puede transferir datos a Meta
                  Platforms Inc. (EE. UU.) bajo el EU-US Data Privacy Framework
                  y cláusulas contractuales tipo. Más información:{" "}
                  <a
                    href="https://www.facebook.com/privacy/policy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-gray-900 dark:text-white underline"
                  >
                    facebook.com/privacy/policy
                  </a>
                </p>
              </SubBlock>
              <SubBlock title="5.2 Google Ads">
                <p>
                  Con tu consentimiento utilizamos el seguimiento de
                  conversiones de Google Ads (Google Ireland Ltd.), incluidas
                  las conversiones mejoradas, para medir qué acciones se
                  realizan tras hacer clic en un anuncio. Google puede
                  transferir datos a EE. UU. bajo el EU-US Data Privacy
                  Framework. Más información:{" "}
                  <a
                    href="https://policies.google.com/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-gray-900 dark:text-white underline"
                  >
                    policies.google.com/privacy
                  </a>
                </p>
              </SubBlock>
            </Block>

            <Block title="6. Pagos">
              <p>
                Los pagos se procesan a través de Stripe (Stripe Payments
                Europe Ltd., Irlanda, y Stripe Inc., EE. UU.). Los datos de
                pago (nombre, datos de la tarjeta o cuenta, email, dirección
                IP) se transmiten directamente a Stripe; nosotros no
                almacenamos datos completos de tarjetas. Base jurídica: art.
                6.1.b RGPD. Más información:{" "}
                <a
                  href="https://stripe.com/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gray-900 dark:text-white underline"
                >
                  stripe.com/privacy
                </a>
              </p>
            </Block>

            <Block title="7. Reserva de clases de prueba y sesiones">
              <p>
                Cuando reservas una clase de prueba o una sesión de
                asesoramiento a través de nuestro formulario de reserva,
                tratamos tu nombre, email, número de teléfono, nivel e
                intereses declarados, franja horaria elegida y la información
                sobre el origen de tu visita (por ejemplo, el anuncio que te
                trajo). Base jurídica: art. 6.1.b RGPD (medidas
                precontractuales) y art. 6.1.f RGPD (organización y análisis
                de nuestro embudo comercial).
              </p>
            </Block>

            <Block title="8. Comunicación por WhatsApp">
              <p>
                Utilizamos WhatsApp (WhatsApp Ireland Ltd. / Meta) como canal
                de comunicación con interesados y alumnos a través de nuestro
                número de negocio. Si nos contactas por WhatsApp o nos facilitas
                tu número al reservar, podremos enviarte confirmaciones,
                recordatorios de clase, información sobre tu plan y mensajes de
                seguimiento, algunos de ellos automatizados. Tratamos tu
                número, tu nombre de perfil y el contenido de los mensajes.
                Base jurídica: art. 6.1.b RGPD para la comunicación relacionada
                con tu reserva o contrato y art. 6.1.a RGPD para mensajes
                informativos y comerciales; puedes oponerte en cualquier
                momento respondiendo «BAJA» o escribiéndonos por email.
                WhatsApp trata los metadatos de la comunicación conforme a su
                propia política de privacidad:{" "}
                <a
                  href="https://www.whatsapp.com/legal/privacy-policy-eea"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gray-900 dark:text-white underline"
                >
                  whatsapp.com/legal/privacy-policy-eea
                </a>
              </p>
            </Block>

            <Block title="9. Comunicación por email">
              <p>
                Enviamos emails transaccionales (confirmaciones, facturas,
                acceso a la plataforma, certificado de garantía) sobre la base
                del contrato (art. 6.1.b RGPD) y emails informativos de
                acompañamiento durante tu formación (art. 6.1.f RGPD), de los
                que puedes darte de baja en cualquier momento mediante el
                enlace incluido en cada mensaje. Si nos escribes a{" "}
                <a
                  href={legal.contactUrl}
                  className="text-gray-900 dark:text-white underline"
                >
                  nuestro formulario de contacto
                </a>
                , conservamos tu mensaje el tiempo necesario para tramitar tu
                solicitud.
              </p>
            </Block>

            <Block title="10. Cuenta de alumno y plataforma de aprendizaje">
              <p>
                Al registrarte en b2c.aprender-aleman.de o
                schule.aprender-aleman.de tratamos tu nombre, email, contraseña
                (cifrada), nivel, objetivo de aprendizaje, plan contratado,
                profesor asignado, clases reservadas y asistidas, tareas,
                resultados de ejercicios y progreso. Estos datos son necesarios
                para prestar el servicio y para aplicar la Garantía de Nivel
                (art. 6.1.b RGPD). Los profesores acceden únicamente a los
                datos de sus propios alumnos.
              </p>
            </Block>

            <Block title="11. Aula virtual y grabación de clases">
              <p>
                Las clases se imparten en nuestra aula virtual propia. Las
                clases pueden grabarse (audio y vídeo) para que el alumno pueda
                repasarlas y con fines de control de calidad y formación de
                nuestro equipo docente. Te informamos de la grabación antes de
                cada clase; la grabación se realiza sobre la base del contrato
                (art. 6.1.b RGPD) y de nuestro interés legítimo en la calidad
                del servicio (art. 6.1.f RGPD). Puedes oponerte a la grabación
                en cualquier momento; en ese caso la clase se imparte sin
                grabar. Las grabaciones se almacenan en Cloudflare R2 de forma
                cifrada, son accesibles únicamente para el alumno, su profesor
                y el personal de administración, y se eliminan automáticamente
                doce (12) meses después de la finalización de tu formación,
                salvo que solicites antes su borrado.
              </p>
            </Block>

            <Block title="12. Hans — tutor de conversación con inteligencia artificial">
              <p>
                Hans es una herramienta de práctica oral que procesa tu voz.
                Para ello utilizamos servicios de terceros como encargados del
                tratamiento: Deepgram Inc. (EE. UU.) para la transcripción de
                voz a texto, ElevenLabs Inc. (EE. UU.) para la síntesis de voz
                y Anthropic PBC (EE. UU.) para la generación de las respuestas
                del tutor. Tus grabaciones de voz se transcriben y se procesan
                para generar la respuesta; conservamos las transcripciones
                asociadas a tu cuenta para mostrarte tu progreso. Base
                jurídica: art. 6.1.b RGPD. Los proveedores están obligados
                contractualmente a no utilizar tus datos para entrenar sus
                modelos. Las transferencias a EE. UU. se basan en cláusulas
                contractuales tipo y, en su caso, en el EU-US Data Privacy
                Framework.
              </p>
            </Block>

            <Block title="13. Programa de recomendación">
              <p>
                Si recomiendas nuestra academia mediante tu enlace personal,
                tratamos la relación entre tu cuenta y la de la persona
                recomendada, la fecha de la recomendación y las clases
                bonificadas resultantes, con el fin de gestionar el programa
                (art. 6.1.b RGPD). A la persona recomendada solo le mostramos
                tu nombre de pila.
              </p>
            </Block>

            <Block title="14. Gestión de contactos y relación comercial">
              <p>
                Registramos nuestras interacciones con interesados y alumnos
                (fecha, canal, resumen del contacto, tareas de seguimiento) en
                nuestro sistema interno de gestión, con el fin de atenderte de
                forma ordenada y evitar comunicaciones duplicadas (art. 6.1.f
                RGPD). Estos registros son accesibles únicamente para nuestro
                equipo comercial y de administración.
              </p>
            </Block>

            <Block title="15. Transferencias internacionales">
              <p>
                El responsable del tratamiento tiene su sede en Estados Unidos,
                por lo que tus datos se tratan fuera del Espacio Económico
                Europeo. Garantizamos un nivel de protección equivalente al
                europeo mediante la aplicación íntegra del RGPD a todos los
                tratamientos, cláusulas contractuales tipo de la Comisión
                Europea con nuestros proveedores y, cuando estos están
                certificados, el EU-US Data Privacy Framework. Puedes solicitar
                una copia de las garantías aplicables escribiendo a{" "}
                <a
                  href={legal.contactUrl}
                  className="text-gray-900 dark:text-white underline"
                >
                  nuestro formulario de contacto
                </a>
                .
              </p>
            </Block>

            <Block title="16. Plazos de conservación">
              <p>
                Datos de interesados que no contratan: hasta 24 meses desde el
                último contacto. Datos de alumnos: durante la vigencia de la
                cuenta y, tras su eliminación, únicamente lo exigido por
                obligaciones legales de conservación (documentos contables y
                fiscales: hasta 10 años). Grabaciones de clases: véase el
                apartado 11. Registros de acceso: 14 días.
              </p>
            </Block>

            <Block title="17. Tus derechos">
              <p>
                Tienes derecho a acceder a tus datos, rectificarlos,
                suprimirlos, limitar su tratamiento, a la portabilidad, a
                oponerte a tratamientos basados en interés legítimo y a retirar
                tu consentimiento en cualquier momento con efecto para el
                futuro. Puedes ejercerlos escribiendo a{" "}
                <a
                  href={legal.contactUrl}
                  className="text-gray-900 dark:text-white underline"
                >
                  nuestro formulario de contacto
                </a>
                . También tienes derecho a presentar una reclamación ante la
                autoridad de control de protección de datos de tu país de
                residencia habitual, de tu lugar de trabajo o del lugar de la
                supuesta infracción.
              </p>
            </Block>

            <Block title="18. Seguridad">
              <p>
                Todas nuestras páginas y plataformas utilizan cifrado TLS/SSL.
                Aplicamos medidas técnicas y organizativas adecuadas para
                proteger tus datos frente a accesos no autorizados, pérdida o
                manipulación.
              </p>
            </Block>

            <Block title="19. Cambios en esta política">
              <p>
                Podemos actualizar esta política cuando cambien nuestros
                servicios o la normativa aplicable. La versión vigente está
                siempre disponible en esta página con su fecha de publicación.
              </p>
              <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
                Versión: {VERSION.id}
              </p>
            </Block>

            <p className="mt-10 text-sm text-gray-500 dark:text-gray-400">
              Versión disponible también en{" "}
              <a href="https://aprender-aleman.de/de/datenschutz" className="text-gray-900 dark:text-white underline">
                alemán (Datenschutzerklärung)
              </a>
              .
            </p>
          </article>
        </Container>
      </Section>
    </LegalShell>
  );
}

function Block({
  title,
  children,
}) {
  return (
    <section className="mt-10 first:mt-8">
      <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{title}</h2>
      <div className="mt-4 space-y-3 text-base leading-relaxed">{children}</div>
    </section>
  );
}

function SubBlock({
  title,
  children,
}) {
  return (
    <div className="mt-6">
      <h3 className="text-lg font-semibold tracking-tight text-gray-900 dark:text-white">{title}</h3>
      <div className="mt-3 space-y-3 text-base leading-relaxed">{children}</div>
    </div>
  );
}
