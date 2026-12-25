// Server only. Pass a mysql2/promise pool and an identity verified by the cloud gateway.
// CREATE TABLE tenon_saves (owner VARBINARY(256), slot VARBINARY(256), revision INT UNSIGNED NOT NULL,
//   payload JSON NOT NULL, PRIMARY KEY(owner,slot));
async function save(pool, owner, request) {
  if (typeof owner !== 'string' || !owner || Buffer.byteLength(owner) > 256) throw Error('Unauthorized')
  const { op, key, revision, value } = request
  if (typeof key !== 'string' || !key.trim() || Buffer.byteLength(key) > 256) throw Error('Invalid key')
  if (op === 'read') {
    const [rows] = await pool.execute(
      'SELECT revision, CAST(payload AS CHAR CHARACTER SET utf8mb4) AS body FROM tenon_saves WHERE owner=? AND slot=?',
      [owner, key],
    )
    return rows.length ? { revision: rows[0].revision, value: JSON.parse(rows[0].body) } : { revision: 0 }
  }
  if (op !== 'write' || !Number.isSafeInteger(revision) || revision < 0 || revision >= 4294967295)
    throw Error('Invalid write')
  const body = JSON.stringify(value)
  if (!body || Buffer.byteLength(body) > 65536) throw Error('Invalid payload')
  if (revision === 0) {
    try {
      await pool.execute('INSERT INTO tenon_saves(owner,slot,revision,payload) VALUES(?,?,1,?)', [
        owner,
        key,
        body,
      ])
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return { conflict: true }
      throw error
    }
  } else {
    const [result] = await pool.execute(
      'UPDATE tenon_saves SET revision=revision+1,payload=? WHERE owner=? AND slot=? AND revision=?',
      [body, owner, key, revision],
    )
    if (result.affectedRows !== 1) return { conflict: true }
  }
  return { revision: revision + 1, value }
}
module.exports = { save }
