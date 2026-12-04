# Released databases (G-27)

Every `.db` file here is a database made by a released version (or, for `schema-1.db`, frozen at an
earlier schema). `test/db.test.ts` migrates **every** file in this folder to the latest schema and checks
nothing was lost. When you release a version, run `npm run db:fixture -- <version>` and commit the file.
Never edit these files, and never delete one.
