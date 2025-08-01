const { ethers } = require("ethers");

/*
 * SOLIDITY MAPPING STORAGE EXPLANATION
 * ====================================
 * 
 * For the FenwickTree.Tree struct:
 * struct Tree {
 *     mapping(uint256 => uint256) data;  // Slot N (placeholder only!)
 *     uint256 size;                      // Slot N+1 (actual value)
 * }
 * 
 * Key Points:
 * 1. The mapping slot (N) is just a PLACEHOLDER - it contains no data
 * 2. Actual mapping data is stored at: keccak256(abi.encode(key, N))
 * 3. The size field (N+1) contains the actual tree size value
 * 
 * This is the official Solidity storage layout as per the documentation:
 * "The value corresponding to a mapping key k is located at keccak256(h(k) . p)"
 * where p is the mapping's slot number and h(k) is the padded key.
 */

// Configuration
const config = {
    rpcUrl: "https://rpc.layeredge.io", // Replace with your RPC URL
    contractAddress: "0x3935a7b8FAeFe80A6f91B0e061A36A49c2E3E782", // Replace with deployed contract address
    
    // Storage slot estimates (will be auto-detected if using --find-slot)
    stakerTreeSlot: 16, // Confirmed slot for stakerTree mapping (size at slot 17)
};

// Initialize provider
const provider = new ethers.providers.JsonRpcProvider(config.rpcUrl);

// Utility functions
function lsb(x) {
    // Least significant bit: x & (~x + 1)
    return x & (~x + 1n);
}

function keccak256(data) {
    // This wrapper is kept for compatibility, but we should use ethers.utils.keccak256 directly
    return ethers.utils.keccak256(data);
}

function solidityKeccak256(types, values) {
    return ethers.utils.solidityKeccak256(types, values);
}

// sleep time expects milliseconds
function sleep (time) {
    return new Promise((resolve) => setTimeout(resolve, time));
}

// Helper to parse LayerEdge RPC format
function parseLayerEdgeStorageValue(rawValue) {
    if (typeof rawValue === 'string' && rawValue.includes(',')) {
        console.log(`  Parsing LayerEdge format: ${rawValue.length} characters`);
        
        try {
            const bytes = rawValue.split(',').map(b => {
                const parsed = parseInt(b.trim());
                if (isNaN(parsed) || parsed < 0 || parsed > 255) {
                    throw new Error(`Invalid byte value: ${b.trim()}`);
                }
                return parsed;
            });
            
            console.log(`  Parsed ${bytes.length} bytes: [${bytes.slice(0, 5).join(',')}...${bytes.slice(-5).join(',')}]`);
            
            // LayerEdge seems to return more than 32 bytes, take only the first 32
            let storageBytes = bytes.slice(0, 32);
            
            // If we have less than 32 bytes, pad with zeros at the beginning
            while (storageBytes.length < 32) {
                storageBytes.unshift(0);
            }
            
            const hexString = '0x' + storageBytes.map(b => b.toString(16).padStart(2, '0')).join('');
            console.log(`  Final 32-byte hex: ${hexString}`);
            
            // Validate the result
            try {
                const value = ethers.BigNumber.from(hexString);
                console.log(`  Decimal value: ${value.toString()}`);
                return hexString;
            } catch (error) {
                console.error(`  Error creating BigNumber from hex: ${error.message}`);
                return '0x0000000000000000000000000000000000000000000000000000000000000000';
            }
            
        } catch (error) {
            console.error(`  Error parsing LayerEdge format: ${error.message}`);
            return '0x0000000000000000000000000000000000000000000000000000000000000000';
        }
    }
    
    // Standard hex format - make sure it's properly formatted
    if (typeof rawValue === 'string' && rawValue.startsWith('0x')) {
        return rawValue;
    }
    
    // Fallback to zero
    return '0x0000000000000000000000000000000000000000000000000000000000000000';
}

// Storage reading functions
async function readStorageSlot(address, slot) {
    // console.log(`Reading storage slot ${slot} at address ${address}`);
    try {
        const rawValue = await provider.getStorageAt(address, slot);
        
        // Parse LayerEdge specific format
        const parsedValue = parseLayerEdgeStorageValue(rawValue);
        
        if (!parsedValue || parsedValue === "") {
            console.log(`  Empty value, returning 0`);
            return ethers.BigNumber.from(0);
        }
        
        const result = ethers.BigNumber.from(parsedValue);
        
        console.log(`  Final BigNumber: ${result.toString()}`);
        
        return result;
    } catch (error) {
        console.error(`Error reading slot ${slot}:`, error.message);
        console.error(`Raw error:`, error);
        return ethers.BigNumber.from(0);
    }
}

async function readMappingValue(address, mappingSlot, key) {
    // console.log(`Reading mapping value for key ${key} at slot ${mappingSlot}`);
    // Calculate storage location: keccak256(abi.encode(key, slot))
    // This is the official Solidity storage layout for mappings
    
    try {
        const keyBytes = ethers.utils.zeroPad(ethers.utils.hexlify(key), 32);
        const slotBytes = ethers.utils.zeroPad(ethers.utils.hexlify(mappingSlot), 32);

        // Proper concatenation using ethers.utils.concat
        const concatenated = ethers.utils.concat([keyBytes, slotBytes]);
        
        // Calculate keccak256 hash
        const storageKey = ethers.utils.keccak256(concatenated);
        console.log(`  Calculated storage key: ${storageKey}`);
        
        return await readStorageSlot(address, storageKey);
    } catch (error) {
        console.error(`Error calculating mapping storage location:`, error.message);
        return ethers.BigNumber.from(0);
    }
}

// Fenwick Tree implementation
class FenwickTreeReader {
    constructor(contractAddress, baseSlot, options = {}) {
        this.contractAddress = contractAddress;
        this.dataSlot = baseSlot; // mapping(uint256 => uint256) data
        this.sizeSlot = baseSlot + 1; // uint256 size
        this.treeData = {};
        this.size = 0;
        
        // Configurable options for batching
        this.batchSize = options.batchSize || 10;
        this.batchDelay = options.batchDelay || 1000; // milliseconds
        this.maxIndex = options.maxIndex || 500; // limit for reading
        this.verbose = options.verbose || false;
    }

    async initialize() {
        // Read tree size
        const sizeValue = await readStorageSlot(this.contractAddress, this.sizeSlot);
        this.size = sizeValue.toNumber();
        console.log(`Tree size: ${this.size}`);
        
        // Read tree data in proper batches
        console.log(`Reading tree data in batches of ${this.batchSize}...`);
        
        // We'll read up to the tree size or the configured limit
        const maxIndex = Math.min(this.size, this.maxIndex);
        
        let totalProcessed = 0;
        let nonZeroEntries = 0;
        
        // Process in batches from the start - don't create all promises upfront
        for (let startIndex = 1; startIndex <= maxIndex; startIndex += this.batchSize) {
            const endIndex = Math.min(startIndex + this.batchSize - 1, maxIndex);
            
            if (this.verbose) {
                console.log(`Processing batch: indices ${startIndex} to ${endIndex}`);
            }
            
            // Create batch of promises for current range only
            const batchPromises = [];
            for (let i = startIndex; i <= endIndex; i++) {
                batchPromises.push(this.readTreeValue(i));
            }
            
            // Wait for current batch to complete
            const batchResults = await Promise.all(batchPromises);
            
            // Count non-zero entries in this batch
            const batchNonZero = batchResults.filter(result => result).length;
            nonZeroEntries += batchNonZero;
            
            totalProcessed = endIndex;
            
            if (this.verbose && batchNonZero > 0) {
                console.log(`  Found ${batchNonZero} non-zero entries in this batch`);
            }
            
            console.log(`Processed ${totalProcessed} / ${maxIndex} indices (${nonZeroEntries} non-zero)`);
            
            // Sleep between batches to avoid overwhelming RPC (except for last batch)
            if (endIndex < maxIndex) {
                if (this.verbose) {
                    console.log(`Waiting ${this.batchDelay}ms before next batch...`);
                }
                await sleep(this.batchDelay);
            }
        }
        
        console.log(`✅ Loaded ${Object.keys(this.treeData).length} non-zero entries from ${totalProcessed} total indices`);
    }

    async readTreeValue(index) {
        try {
            const value = await readMappingValue(this.contractAddress, this.dataSlot, index);
            if (!value.isZero()) {
                this.treeData[index] = value;
                return true; // Found non-zero entry
            }
            return false; // Zero entry
        } catch (error) {
            console.error(`Error reading index ${index}:`, error);
            return false;
        }
    }

    query(index) {
        let sum = ethers.BigNumber.from(0);
        let currentIndex = ethers.BigNumber.from(index);
        
        while (currentIndex.gt(0)) {
            const value = this.treeData[currentIndex.toNumber()];
            if (value) {
                sum = sum.add(value);
            }
            
            // index -= lsb(index)
            const lsbValue = lsb(currentIndex.toBigInt());
            currentIndex = currentIndex.sub(ethers.BigNumber.from(lsbValue.toString()));
        }
        
        return sum;
    }

    findByCumulativeFrequency(freq) {
        let idx = ethers.BigNumber.from(0);
        let bitMask = this.highestPowerOfTwo(this.size);
        let remainingFreq = ethers.BigNumber.from(freq);

        while (bitMask.gt(0)) {
            const next = idx.add(bitMask);
            if (next.lte(this.size)) {
                const value = this.treeData[next.toNumber()];
                const nextValue = value || ethers.BigNumber.from(0);
                
                if (nextValue.lt(remainingFreq)) {
                    remainingFreq = remainingFreq.sub(nextValue);
                    idx = next;
                }
            }
            bitMask = bitMask.shr(1);
        }

        return idx.add(1); // +1 since idx is the largest with prefixSum < freq
    }

    highestPowerOfTwo(x) {
        let power = ethers.BigNumber.from(1);
        while (power.shl(1).lte(x)) {
            power = power.shl(1);
        }
        return power;
    }

    // Debug helper to print tree structure
    printTreeData() {
        const totalItems = Object.keys(this.treeData).length;
        const sortedKeys = Object.keys(this.treeData).sort((a, b) => parseInt(a) - parseInt(b));
        
        console.log("\n=== Fenwick Tree Data ===");
        console.log(`Tree Size: ${this.size}`);
        console.log(`Total Non-Zero Items: ${totalItems}`);
        console.log(`Storage Efficiency: ${((totalItems / this.size) * 100).toFixed(2)}%`);
        
        if (totalItems > 0) {
            const minIndex = Math.min(...sortedKeys.map(k => parseInt(k)));
            const maxIndex = Math.max(...sortedKeys.map(k => parseInt(k)));
            console.log(`Index Range: ${minIndex} to ${maxIndex}`);
            
            // Calculate total sum of all values
            const totalSum = sortedKeys.reduce((sum, key) => {
                return sum.add(this.treeData[key]);
            }, ethers.BigNumber.from(0));
            console.log(`Total Sum of Values: ${totalSum.toString()}`);
        }
        
        console.log("\nTree Data:");
        if (totalItems === 0) {
            console.log("  (No non-zero entries found)");
        } else {
            sortedKeys.forEach(key => {
                console.log(`  [${key}]: ${this.treeData[key].toString()}`);
            });
        }
        
        console.log("=========================\n");
        
        return {
            totalItems,
            treeSize: this.size,
            storageEfficiency: (totalItems / this.size) * 100,
            data: this.treeData
        };
    }
}

// Verify storage layout by checking multiple slots
async function verifyStorageLayout(contractAddress, startSlot, endSlot) {
    console.log("\n=== Storage Layout Analysis ===");
    
    for (let slot = startSlot; slot <= endSlot; slot++) {
        try {
            const value = await readStorageSlot(contractAddress, slot);
            console.log(`Slot ${slot}: ${value.toString()} (0x${value.toHexString()})`);
            
            // Check if this looks like the size field
            if (value.gt(0) && value.lte(100000000)) {
                console.log(`  -> Potential tree size: ${value.toString()}`);
                
                // Test if previous slot is the mapping placeholder
                const mappingSlot = slot - 1;
                const mappingPlaceholder = await readStorageSlot(contractAddress, mappingSlot);
                console.log(`  -> Mapping placeholder at slot ${mappingSlot}: ${mappingPlaceholder.toString()}`);
                
                // Test reading actual mapping data
                console.log(`  -> Testing mapping data access:`);
                for (let testKey = 1; testKey <= 5; testKey++) {
                    const mappingValue = await readMappingValue(contractAddress, mappingSlot, testKey);
                    if (mappingValue.gt(0)) {
                        console.log(`    Key ${testKey}: ${mappingValue.toString()}`);
                    }
                }
            }
        } catch (error) {
            console.log(`Slot ${slot}: Error reading - ${error.message}`);
        }
    }
}

// Storage slot finder helper
async function findStorageSlot(contractAddress, startSlot = 15, endSlot = 25) {
    console.log(`Searching for stakerTree storage slot between ${startSlot} and ${endSlot}...`);
    
    // First, let's analyze the storage layout
    await verifyStorageLayout(contractAddress, startSlot, endSlot);
    
    for (let slot = startSlot; slot <= endSlot; slot++) {
        try {
            // Check if this could be the size slot (should be a reasonable number)
            const sizeValue = await readStorageSlot(contractAddress, slot);
            
            if (sizeValue.gt(0) && sizeValue.lte(100000000)) { // MAX_USERS is 100_000_000
                console.log(`\nPotential size at slot ${slot}: ${sizeValue.toString()}`);
                
                // Check if previous slot is the mapping (should be empty/zero)
                const dataSlot = slot - 1;
                const mappingPlaceholder = await readStorageSlot(contractAddress, dataSlot);
                console.log(`  Mapping placeholder at slot ${dataSlot}: ${mappingPlaceholder.toString()}`);
                
                // Test actual mapping data access
                const testValue = await readMappingValue(contractAddress, dataSlot, 1);
                console.log(`  Testing mapping data with key 1: ${testValue.toString()}`);
                
                if (testValue.gt(0) || sizeValue.toString() === "100000000") {
                    console.log(`  -> ✅ Found stakerTree at data slot ${dataSlot}, size slot ${slot}`);
                    return dataSlot;
                }
            }
        } catch (error) {
            // Continue searching
        }
    }
    
    throw new Error("Could not find stakerTree storage slot");
}

// Quick test function to verify slot 16 mapping access
async function testSlot16Access() {
    console.log("\n=== Testing Slot 16 Mapping Access ===");
    
    const mappingSlot = 16;
    const sizeSlot = 17;
    
    try {
        // Test reading the size first
        console.log(`\n1. Reading size from slot ${sizeSlot}:`);
        const size = await readStorageSlot(config.contractAddress, sizeSlot);
        console.log(`Tree size: ${size.toString()}`);
        
        // Test reading mapping placeholder
        console.log(`\n2. Reading mapping placeholder from slot ${mappingSlot}:`);
        const placeholder = await readStorageSlot(config.contractAddress, mappingSlot);
        console.log(`Mapping placeholder: ${placeholder.toString()} (should be 0)`);
        
        // Test reading actual mapping data
        console.log(`\n3. Testing mapping data access:`);
        const testKeys = [1, 2, 3, 5, 10];
        
        for (const key of testKeys) {
            const value = await readMappingValue(config.contractAddress, mappingSlot, key);
            if (value.gt(0)) {
                console.log(`✅ Found data: tree.data[${key}] = ${value.toString()}`);
            } else {
                console.log(`   tree.data[${key}] = 0 (empty)`);
            }
        }
        
        return { mappingSlot, sizeSlot, size: size.toNumber() };
        
    } catch (error) {
        console.error("Error testing slot 16:", error.message);
        throw error;
    }
}

// Main execution
async function main() {
    try {
        console.log("Starting Fenwick Tree reader...");
        console.log(`Contract: ${config.contractAddress}`);
        console.log(`RPC: ${config.rpcUrl}`);
        
        // If user specified slot 16, test it directly
        if (config.stakerTreeSlot === 16 || config.stakerTreeSlot === 17) {
            const testResult = await testSlot16Access();
            
            //if (testResult.size > 0) {
                //console.log(`\n✅ Confirmed: Tree found at slot ${testResult.mappingSlot}, size at slot ${testResult.sizeSlot}`);
                
                // Configure reader options
                const readerOptions = {
                    batchSize: 10,
                    batchDelay: 1000,
                    maxIndex: 500,
                    verbose: process.argv.includes("--verbose")
                };
                
                // Initialize tree reader with confirmed slots and options
                const treeReader = new FenwickTreeReader(config.contractAddress, testResult.mappingSlot, readerOptions);
                await treeReader.initialize();
                
                // Example queries
                console.log("\n--- Example Queries ---");
                
                // Query first few indices
                for (let i = 1; i <= 100; i++) {
                    const result = treeReader.query(i);
                    console.log(`query(${i}) = ${result.toString()}`);
                }
                
                // Print tree structure if requested

                treeReader.printTreeData();
                
                
                console.log("\n✅ Done!");
                return;
            //}
        }
        
        // Fallback to auto-detection
        let treeDataSlot = config.stakerTreeSlot;
        
        if (process.argv.includes("--find-slot")) {
            treeDataSlot = await findStorageSlot(config.contractAddress);
            console.log(`Found stakerTree data slot: ${treeDataSlot}`);
        }
        
        // Configure reader options for fallback
        const readerOptions = {
            batchSize: 10,
            batchDelay: 1000,
            maxIndex: 500,
            verbose: process.argv.includes("--verbose")
        };
        
        // Initialize tree reader
        const treeReader = new FenwickTreeReader(config.contractAddress, treeDataSlot, readerOptions);
        await treeReader.initialize();
        
       
        
        // Find by cumulative frequency example
        if (Object.keys(treeReader.treeData).length > 0) {
            const freq = 5;
            const index = treeReader.findByCumulativeFrequency(freq);
            console.log(`\nfindByCumulativeFrequency(${freq}) = ${index.toString()}`);
        }
        
        // Print tree structure if requested
        if (process.argv.includes("--debug")) {
            treeReader.printTreeData();
        }

         // Example queries
         console.log("\n--- Example Queries ---");
        
         console.log('treeReader.size', treeReader.size);
         // Query first few indices
         for (let i = 1; i <= Math.min(100, treeReader.size); i++) {
             const result = treeReader.query(i);
             console.log(`query(${i}) = ${result.toString()}`);
         }
        
        console.log("\nDone!");
        
    } catch (error) {
        console.error("Error:", error);
        process.exit(1);
    }
}

// Export for use as module
module.exports = {
    FenwickTreeReader,
    findStorageSlot,
    readStorageSlot,
    readMappingValue,
    verifyStorageLayout,
    testSlot16Access
};

// Run if called directly
if (require.main === module) {
    main();
} 