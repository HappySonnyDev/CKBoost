#![no_std]
#![no_main]

// The wallet's input lock authenticates the recipient. This script controls
// only the QAUDT dispenser cell and never accepts an external signer or proof.
use ckb_std::{
    ckb_constants::{
        CellField,
        Source::{self, Input, Output},
    },
    error::SysError,
    syscalls::{load_cell_by_field, load_cell_data, load_script, load_script_hash},
};

ckb_std::entry!(program_entry);
ckb_std::default_alloc!();

type Hash = [u8; 32];
const GRANT: u16 = 25;
const BATCH: u128 = 800;
const CAPACITY: u64 = 155 * 100_000_000;
const MAX_WALLET_INPUTS: usize = 16;
const QAUDT: Hash = [
    0xb9, 0x04, 0xa8, 0x0d, 0x4e, 0x2d, 0xd2, 0xf2, 0x7d, 0x9a, 0x22, 0xcf, 0x15, 0x1e, 0x33, 0x65,
    0x7e, 0x1e, 0x62, 0x8a, 0xd7, 0x24, 0x82, 0x1a, 0x3f, 0x6b, 0x12, 0x74, 0x4f, 0xe2, 0x66, 0x9e,
];
// Account 1 gets its deposit capacity back when the last 25 tokens leave.
const OWNER: Hash = [
    0xf3, 0xda, 0x4d, 0x63, 0x10, 0xb0, 0x3c, 0x2c, 0x62, 0xf3, 0xce, 0x5d, 0x6b, 0x15, 0x73, 0xda,
    0x34, 0x32, 0x54, 0x9b, 0x7e, 0x2f, 0xaa, 0x78, 0xd8, 0x4e, 0x4a, 0x6e, 0x7b, 0x24, 0x51, 0x92,
];

#[repr(i8)]
enum Error {
    Script = 1,
    Inputs,
    Outputs,
    Capacity,
    PlainCell,
    Token,
    Amount,
    Payout,
    Remainder,
    Refund,
}

fn field<const N: usize>(
    source: Source,
    index: usize,
    field: CellField,
) -> Result<[u8; N], SysError> {
    let mut bytes = [0; N];
    match load_cell_by_field(&mut bytes, 0, index, source, field) {
        Ok(n) if n == N => Ok(bytes),
        Ok(_) => Err(SysError::Encoding),
        Err(e) => Err(e),
    }
}

fn lock(source: Source, index: usize) -> Result<Hash, SysError> {
    field(source, index, CellField::LockHash)
}

fn check_capacity(source: Source, index: usize) -> Result<(), Error> {
    if field(source, index, CellField::Capacity) != Ok(CAPACITY.to_le_bytes()) {
        return Err(Error::Capacity);
    }
    Ok(())
}

fn plain(source: Source, index: usize) -> Result<(), Error> {
    if field::<32>(source, index, CellField::TypeHash) != Err(SysError::ItemMissing)
        || load_cell_data(&mut [0; 1], 0, index, source) != Ok(0)
    {
        return Err(Error::PlainCell);
    }
    Ok(())
}

fn tokens(source: Source, index: usize) -> Result<u16, Error> {
    let mut data = [0; 16];
    if field(source, index, CellField::TypeHash) != Ok(QAUDT)
        || load_cell_data(&mut data, 0, index, source) != Ok(16)
    {
        return Err(Error::Token);
    }
    let raw = u128::from_le_bytes(data);
    if raw == 0 || raw > BATCH || raw as u16 % GRANT != 0 {
        return Err(Error::Amount);
    }
    Ok(raw as u16)
}

fn validate() -> Result<(), Error> {
    // A canonical Molecule script with no args is 53 bytes. Hash type
    // Data2 (4) pins the code by its contents and selects VM version 2.
    let mut script = [0; 53];
    let mut faucet = [0; 32];
    if load_script(&mut script, 0) != Ok(script.len())
        || script[48] != 4
        || load_script_hash(&mut faucet, 0) != Ok(32)
    {
        return Err(Error::Script);
    }

    let recipient = lock(Input, 0).map_err(|_| Error::Inputs)?;
    if recipient == faucet {
        return Err(Error::Inputs);
    }
    plain(Input, 0)?;
    let mut last_input = 1;
    while last_input < MAX_WALLET_INPUTS && lock(Input, last_input) == Ok(recipient) {
        plain(Input, last_input)?;
        last_input += 1;
    }
    if lock(Input, last_input) != Ok(faucet)
        || lock(Input, last_input + 1) != Err(SysError::IndexOutOfBound)
    {
        return Err(Error::Inputs);
    }
    check_capacity(Input, last_input)?;
    let balance = tokens(Input, last_input)?;

    if lock(Output, 0) != Ok(recipient) || tokens(Output, 0)? != GRANT {
        return Err(Error::Payout);
    }
    let last_output = match lock(Output, 2) {
        Err(SysError::IndexOutOfBound) => 1,
        Ok(_)
            if lock(Output, 3) == Err(SysError::IndexOutOfBound)
                && lock(Output, 1) == Ok(recipient) =>
        {
            plain(Output, 1)?;
            2
        }
        _ => return Err(Error::Outputs),
    };
    check_capacity(Output, last_output)?;
    if balance == GRANT {
        if lock(Output, last_output) != Ok(OWNER) {
            return Err(Error::Refund);
        }
        plain(Output, last_output)?;
    } else if lock(Output, last_output) != Ok(faucet)
        || tokens(Output, last_output)? != balance - GRANT
    {
        return Err(Error::Remainder);
    }
    Ok(())
}

fn program_entry() -> i8 {
    match validate() {
        Ok(()) => 0,
        Err(e) => e as i8,
    }
}
