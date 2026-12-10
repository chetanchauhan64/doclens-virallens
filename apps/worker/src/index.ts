import { config } from "@doclens/core/config";
import { checkDatabase } from "@doclens/core/migrate";
import { connect } from "@doclens/core/db";

const settings = config();
const db = connect(settings.DATABASE_URL);
await checkDatabase(db, settings.EMBEDDING_MODEL);
await db.end();
