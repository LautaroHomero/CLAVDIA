import type { Indication } from "../../types";
import { dateShort } from "../../format";
import { Card, Empty, ErrorText, Loading, Row, Screen, T } from "../../ui";

const KIND: Record<Indication["kind"], string> = {
  mensaje: "Indicaciones",
  receta: "Receta",
  orden: "Estudios",
  derivacion: "Interconsulta",
};

/** Lo que tu profesional te dejó al cerrar la consulta: indicaciones, recetas y órdenes. Solo lectura. */
export function Indicaciones({
  data,
  error,
  reload,
}: {
  data: Indication[] | null;
  error: string;
  reload: () => Promise<void>;
}) {
  return (
    <Screen onRefresh={reload}>
      <T v="title">Indicaciones</T>
      <T v="small" muted>
        Lo que te indicó tu profesional. Ante cualquier duda, consultalo con él o ella.
      </T>
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && data.length === 0 && <Empty>Todavía no tenés indicaciones.</Empty>}
      {data?.map((i) => (
        <Card key={`${i.kind}-${i.id}`}>
          <Row style={{ justifyContent: "space-between" }}>
            <T v="label">{KIND[i.kind]}</T>
            <T v="small" muted>
              {dateShort(i.date.slice(0, 10))}
            </T>
          </Row>
          <T v="h2">{i.title}</T>
          {!!i.body && <T v="body">{i.body}</T>}
          {!!i.organization && (
            <T v="small" muted>
              {i.organization}
            </T>
          )}
        </Card>
      ))}
    </Screen>
  );
}
