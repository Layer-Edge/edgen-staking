# Fenwick Tree Reader

This script reads Fenwick tree data directly from the LayerEdgeStaking contract's storage slots and implements the query functions off-chain using ethers.js 5.7.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Configure the script by editing `readFenwickTree.js`:
```javascript
const config = {
    rpcUrl: "https://your-rpc-endpoint.com", // Your RPC URL
    contractAddress: "0x...", // Your deployed contract address
    stakerTreeSlot: 50, // Estimated storage slot (adjust if needed)
};
```

## Usage

### Basic Usage
```bash
npm start
```

### Find Storage Slot Automatically
If you're not sure about the storage slot location:
```bash
npm run find-slot
```

### Debug Mode
To see the complete tree structure:
```bash
npm run debug
```

### Verbose Mode
To see detailed batch processing information:
```bash
npm run verbose
```

### Full Debug Mode
To see both tree structure and detailed processing:
```bash
npm run full
```

### Manual Usage
```bash
# Basic run
node readFenwickTree.js

# Find storage slot
node readFenwickTree.js --find-slot

# Debug mode
node readFenwickTree.js --debug
```

## How It Works

### Understanding Solidity Mapping Storage

Solidity mappings have a unique storage layout that's important to understand:

1. **Mapping Placeholder**: The mapping variable itself occupies one storage slot, but this slot contains **no actual data** - it's just a placeholder.

2. **Actual Data Location**: The actual key-value pairs are stored at locations calculated using:
   ```
   storageLocation = keccak256(abi.encode(key, mappingSlot))
   ```

3. **Why This Design**: This scattered storage prevents mappings from "colliding" with other variables and allows for unlimited keys without predicting storage usage.

For our `FenwickTree.Tree` struct:
```solidity
struct Tree {
    mapping(uint256 => uint256) data;  // Slot N (empty placeholder)
    uint256 size;                      // Slot N+1 (actual value)
}
```

### Storage Layout
The script reads the `FenwickTree.Tree` struct from contract storage:
- **Slot N**: `mapping(uint256 => uint256) data` - **PLACEHOLDER ONLY** (contains no data)
- **Slot N+1**: `uint256 size` - The actual tree size value

**Important**: The mapping slot is just a placeholder! The actual mapping data is stored at locations calculated by `keccak256(abi.encode(key, N))` where N is the mapping's slot number.

### Reading Process

1. **Find Storage Slot**: Either use the estimated slot or automatically search for it
2. **Read Tree Size**: Read the size from the size slot  
3. **Batch Processing**: Read tree data in configurable batches to avoid overwhelming the RPC
4. **Rate Limiting**: Wait between batches to respect RPC rate limits
5. **Implement Queries**: Execute the query functions off-chain

### Batch Processing Features

- **Configurable Batch Size**: Default 10 requests per batch (adjustable)
- **Rate Limiting**: 1-second delay between batches (configurable)
- **Smart Batching**: Only creates promises for current batch, not all upfront
- **Progress Tracking**: Shows real-time progress and non-zero entry counts
- **RPC-Friendly**: Designed to work with rate-limited RPC endpoints

### Available Functions

- `query(index)`: Get prefix sum up to index
- `findByCumulativeFrequency(freq)`: Find index by cumulative frequency
- `printTreeData()`: Debug helper that prints tree structure and returns statistics:
  - Total number of non-zero items
  - Tree size and storage efficiency
  - Index range and sum of all values
  - Complete tree data listing

## Examples

```javascript
// Use as a module
const { FenwickTreeReader } = require('./readFenwickTree');

async function example() {
    // Configure batch processing options
    const options = {
        batchSize: 5,        // 5 requests per batch (slower but safer)
        batchDelay: 2000,    // 2 second delay between batches
        maxIndex: 100,       // Only read first 100 indices
        verbose: true        // Show detailed batch processing
    };
    
    const reader = new FenwickTreeReader(contractAddress, dataSlot, options);
    await reader.initialize();
    
    // Query prefix sum for index 5
    const result = reader.query(5);
    console.log(`Prefix sum for index 5: ${result.toString()}`);
    
    // Find by cumulative frequency
    const index = reader.findByCumulativeFrequency(10);
    console.log(`Index for cumulative frequency 10: ${index.toString()}`);
    
    // Print tree statistics and data
    const stats = reader.printTreeData();
    console.log(`Found ${stats.totalItems} active entries`);
    console.log(`Storage efficiency: ${stats.storageEfficiency.toFixed(2)}%`);
}
```

### Sample Output

When you run `npm run debug`, you'll see output like:

```
=== Fenwick Tree Data ===
Tree Size: 100000000
Total Non-Zero Items: 1247
Storage Efficiency: 0.00%
Index Range: 1 to 50000
Total Sum of Values: 1247

Tree Data:
  [1]: 1
  [2]: 1
  [3]: 2
  [5]: 1
  [10]: 5
  ...
=========================
```

## Storage Slot Calculation

The storage slot depends on your contract's layout:

1. **OpenZeppelin Upgradeable Contracts**: Use storage gaps (~200-300 slots)
2. **Your State Variables**: Count each variable's slots
3. **stakerTree Location**: Usually near the end of your variables

If the automatic slot finder doesn't work, you may need to:
- Deploy to a test network and use Hardhat's storage layout
- Manually calculate based on your contract's complete inheritance chain
- Add a temporary getter function to verify the slot

## Troubleshooting

### "Could not find stakerTree storage slot"
- Adjust the search range in `findStorageSlot()`
- Manually calculate the storage slot
- Check if the contract is properly deployed

### High RPC Usage
- The script batches requests to avoid overwhelming the RPC
- Adjust `batchSize` if needed
- Use a faster RPC endpoint for large trees

### Zero Results
- Verify the contract address is correct
- Check if there's any staked data in the tree
- Ensure the storage slot is correct

## Security Note

This script only reads data from the blockchain. All Ethereum storage is public and readable, even for `private` variables. This is a fundamental property of blockchain transparency. 