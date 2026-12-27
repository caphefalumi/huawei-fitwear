/**
 * IMU-RepNet (checkpoint repnet-slow) on MindSpore Lite. The model file is
 * services/repnet-replay/model/imu_repnet.onnx converted to .ms; docs/watch/rep-counting.md says
 * how.
 */
import { resourceManager } from '@kit.LocalizationKit';
import { mindSporeLite } from '@kit.MindSporeLiteKit';
import { REPNET_TOKENS, RepNetOutput } from './RepCounter';

export const REPNET_MODEL_FILE: string = 'repnet/imu_repnet.ms';

function output(tensors: mindSporeLite.MSTensor[], name: string, position: number): Float32Array {
  const tensor =
    tensors.find((item: mindSporeLite.MSTensor) => item.name === name) ?? tensors[position];
  const values = new Float32Array(tensor.getData());
  if (values.length !== REPNET_TOKENS) {
    throw new Error(`RepNet output ${tensor.name} has ${values.length} values`);
  }
  return values;
}

export class RepNet {
  private readonly model: mindSporeLite.Model;

  private constructor(model: mindSporeLite.Model) {
    this.model = model;
  }

  static async load(resources: resourceManager.ResourceManager): Promise<RepNet> {
    let bytes: Uint8Array;
    try {
      bytes = await resources.getRawFileContent(REPNET_MODEL_FILE);
    } catch (err) {
      // The caller reports it and leaves reps to the buttons.
      throw err as Error;
    }
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    // fp32 keeps the accuracy the model was validated with.
    const context: mindSporeLite.Context = {
      target: ['cpu'],
      cpu: { threadNum: 2, precisionMode: 'enforce_fp32' },
    };
    return new RepNet(await mindSporeLite.loadModelFromBuffer(buffer, context));
  }

  async run(window: Float32Array): Promise<RepNetOutput> {
    const inputs = this.model.getInputs();
    inputs[0].setData(window.buffer);
    const outputs = await this.model.predict(inputs);
    const result: RepNetOutput = {
      periodicity: output(outputs, 'periodicity', 0),
      rate: output(outputs, 'rate', 1),
    };
    return result;
  }
}
